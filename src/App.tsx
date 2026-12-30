import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronUp, X } from "lucide-react";
import { ApiConfigModal } from "./components/ApiConfigModal";
import { CleanerView } from "./components/CleanerView";
import { ConsoleView } from "./components/ConsoleView";
import { DashboardView } from "./components/DashboardView";
import { PowerView } from "./components/PowerView";
import { NetworkView } from "./components/NetworkView";
import { NvidiaView } from "./components/NvidiaView";
import { SettingsModal } from "./components/SettingsModal";
import { SnowfallOverlay } from "./components/SnowfallOverlay";
import { SystemView } from "./components/SystemView";
import type { TelemetrySample } from "./components/TelemetryChart";
import { Titlebar } from "./components/Titlebar";
import {
  type TweakCategoryFilter,
  TweaksView,
} from "./components/TweaksView";
import {
  type AutoBackupTrigger,
  classifyRestorePointLogLevel,
  DEFAULT_BACKUP_PREFS,
  shouldRecordBackupTimestamp,
  shouldRunAutoBackup,
} from "./lib/backupPolicy";
import {
  analyzeProcesses,
  applyAiPowerPlan,
  applyNetworkTweak,
  applyNvidiaGamingPreset,
  applyNvidiaSetting,
  applyTweak,
  createRestorePoint,
  fetchProviderModels,
  flushNetworkDns,
  getAiConfig,
  getAiPowerPlanState,
  getAiProviders,
  getAppVersion,
  getBackupPrefs,
  getBackupStatus,
  getCpuTopology,
  getHardwareSpecs,
  getNetworkOverview,
  getNvidiaAppPowerMode,
  getNvidiaStatus,
  getSystemStats,
  getTweaks,
  getUiPrefs,
  isTauriRuntime,
  killSelectedProcesses,
  openDataDir,
  openExternalUrl,
  openSystemRestore,
  pickGameExecutable,
  proposeAiPowerPlan,
  proposeOfflinePowerPlan,
  refreshBaseline,
  rescanSystem,
  restartAsAdmin,
  restoreNvidiaBaseline,
  revertAiPowerPlan,
  revertNetworkTweak,
  revertTweak,
  runNetworkPingTest,
  runSystemDiagnostics,
  saveAiConfig,
  saveBackupPrefs,
  saveUiPrefs,
  setNetworkDnsPreset,
  setNvidiaAppPowerMode,
  testAiConnection,
  verifyTweaks,
} from "./lib/tauri";
import type {
  ActionTweakResult,
  AiConfig,
  AiConnectionTestResult,
  AiPowerPlanProposal,
  AiProviderPreset,
  AnalyzeProcessesResult,
  BackupPrefs,
  BackupStatus,
  CleanerMode,
  CommandResult,
  ConsoleLogEntry,
  ConsoleLogLevel,
  CpuTopology,
  DnsPresetId,
  HardwareSpecs,
  KillProcessTarget,
  KillProcessesResult,
  NavTab,
  NetworkOverview,
  NetworkPingReport,
  NetworkTweakItem,
  NvidiaActionResult,
  NvidiaAppPowerMode,
  NvidiaStatus,
  PowerPlanGoal,
  PowerPlanState,
  PresetProgress,
  SystemDiagnostics,
  SystemStats,
  TweakCategory,
  TweakWithStatus,
  UiTheme,
} from "./types/contract";

const MAX_HISTORY = 60;
const MAX_LOGS = 200;
const POLL_INTERVAL_MS = 1500;
const TOAST_DURATION_MS = 4500;
const EXTERNAL_ACTION_COOLDOWN_MS = 500;
const WINTER_THEME_STORAGE_KEY = "forceopti_winter_theme";
const LOGO_SNOWFLAKE_STORAGE_KEY = "forceopti_logo_snowflake";
const TUTORIAL_URL = "https://forceopti.github.io/#guides";

function loadInitialWinterTheme(): boolean {
  try {
    const stored = window.localStorage.getItem(WINTER_THEME_STORAGE_KEY);
    if (stored === "false") return false;
    return true;
  } catch {
    return true;
  }
}

function loadInitialLogoSnowflake(): boolean {
  try {
    return window.localStorage.getItem(LOGO_SNOWFLAKE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

interface ToastState {
  id: string;
  success: boolean;
  message: string;
}

const INITIAL_STATS: SystemStats = {
  cpu_usage: 0,
  ram_used_gb: 0,
  ram_total_gb: 0,
  process_count: 0,
  is_admin: false,
};

function formatTime(date: Date): string {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function formatRestoreLabel(date: Date): string {
  const yyyy = date.getFullYear();
  const mo = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `ForceOpti ${yyyy}-${mo}-${dd} ${hh}:${mm}`;
}

function createLogId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("dashboard");
  const [stats, setStats] = useState<SystemStats>(INITIAL_STATS);
  const [history, setHistory] = useState<TelemetrySample[]>([]);
  const [tweaks, setTweaks] = useState<TweakWithStatus[]>([]);
  const [tweaksCategory, setTweaksCategory] =
    useState<TweakCategoryFilter>("all");
  const [skippedSafeIds, setSkippedSafeIds] = useState<Set<string>>(
    () => new Set()
  );
  const [tweaksLoading, setTweaksLoading] = useState(true);
  const [busyTweakIds, setBusyTweakIds] = useState<Set<string>>(
    () => new Set()
  );
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restartBusy, setRestartBusy] = useState(false);
  const [actionResults, setActionResults] = useState<
    Record<string, ActionTweakResult>
  >({});
  const [presetProgress, setPresetProgress] = useState<PresetProgress | null>(
    null
  );
  const [cleanerMode, setCleanerMode] = useState<CleanerMode>("offline");
  const [aiProviders, setAiProviders] = useState<AiProviderPreset[]>([]);
  const [aiConfig, setAiConfig] = useState<AiConfig>({
    provider_id: "gemini",
    base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
    api_key: "",
    model: "",
    provider_keys: {},
    provider_models: {},
  });
  const [apiModalOpen, setApiModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [appVersion, setAppVersion] = useState("1.0.1");
  const [cleanerAnalyzing, setCleanerAnalyzing] = useState(false);
  const [cleanerKilling, setCleanerKilling] = useState(false);
  const [cleanerAnalysis, setCleanerAnalysis] =
    useState<AnalyzeProcessesResult | null>(null);
  const [cleanerError, setCleanerError] = useState<string | null>(null);
  const [selectedProcessNames, setSelectedProcessNames] = useState<Set<string>>(
    () => new Set()
  );
  const [theme, setTheme] = useState<UiTheme>("dark");
  const [glass, setGlass] = useState(false);
  const [winterTheme, setWinterTheme] = useState<boolean>(
    loadInitialWinterTheme
  );
  const [showLogoSnowflake, setShowLogoSnowflake] = useState<boolean>(
    loadInitialLogoSnowflake
  );
  const [hardware, setHardware] = useState<HardwareSpecs | null>(null);
  const [cpuTopology, setCpuTopology] = useState<CpuTopology | null>(null);
  const [hardwareLoading, setHardwareLoading] = useState(false);
  const [hardwareError, setHardwareError] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<SystemDiagnostics | null>(
    null
  );
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
  const [diagnosticsError, setDiagnosticsError] = useState<string | null>(null);
  const [backupPrefs, setBackupPrefs] = useState<BackupPrefs>(
    DEFAULT_BACKUP_PREFS
  );
  const [backupStatus, setBackupStatus] = useState<BackupStatus | null>(null);
  const [backupStatusLoading, setBackupStatusLoading] = useState(false);
  const [tweaksVerifying, setTweaksVerifying] = useState(false);
  const [powerPlanState, setPowerPlanState] = useState<PowerPlanState | null>(
    null
  );
  const [powerPlanProposal, setPowerPlanProposal] =
    useState<AiPowerPlanProposal | null>(null);
  const [powerPlanBusy, setPowerPlanBusy] = useState(false);
  const [powerPlanError, setPowerPlanError] = useState<string | null>(null);
  const [nvidiaStatus, setNvidiaStatus] = useState<NvidiaStatus | null>(null);
  const [nvidiaLoading, setNvidiaLoading] = useState(false);
  const [nvidiaBusy, setNvidiaBusy] = useState(false);
  const [nvidiaBusySettingId, setNvidiaBusySettingId] = useState<string | null>(
    null
  );
  const [nvidiaAppExe, setNvidiaAppExe] = useState("cs2.exe");
  const [nvidiaAppPower, setNvidiaAppPower] =
    useState<NvidiaAppPowerMode | null>(null);
  const [nvidiaAppLoading, setNvidiaAppLoading] = useState(false);
  const [nvidiaAppBusy, setNvidiaAppBusy] = useState(false);
  const [networkOverview, setNetworkOverview] =
    useState<NetworkOverview | null>(null);
  const [networkLoading, setNetworkLoading] = useState(false);
  const [networkPingReport, setNetworkPingReport] =
    useState<NetworkPingReport | null>(null);
  const [networkPingBusy, setNetworkPingBusy] = useState(false);
  const [networkPingError, setNetworkPingError] = useState<string | null>(null);
  const [networkBusyTweakIds, setNetworkBusyTweakIds] = useState<Set<string>>(
    () => new Set()
  );
  const [networkRevertingAll, setNetworkRevertingAll] = useState(false);
  const [networkFlushDnsBusy, setNetworkFlushDnsBusy] = useState(false);
  const [networkFlushDnsStatus, setNetworkFlushDnsStatus] = useState<{
    success: boolean;
    text: string;
  } | null>(null);
  const [networkDnsPresetBusy, setNetworkDnsPresetBusy] = useState(false);
  const [networkLastDnsCmd, setNetworkLastDnsCmd] = useState<string | null>(
    null
  );
  const [logs, setLogs] = useState<ConsoleLogEntry[]>([]);
  const [unreadError, setUnreadError] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const previewMode = !isTauriRuntime();
  const pollInFlightRef = useRef(false);
  const presetRunningRef = useRef(false);
  const busyTweakIdsRef = useRef<Set<string>>(new Set());
  const tweaksLoadingRef = useRef(false);
  const tweaksVerifyingRef = useRef(false);
  const restartBusyRef = useRef(false);
  const hardwareLoadingRef = useRef(false);
  const diagnosticsLoadingRef = useRef(false);
  const restoreBusyRef = useRef(false);
  const cleanerBusyRef = useRef(false);
  const powerPlanBusyRef = useRef(false);
  const nvidiaBusyRef = useRef(false);
  const nvidiaAppBusyRef = useRef(false);
  const nvidiaAppExeRef = useRef("cs2.exe");
  const networkLoadingRef = useRef(false);
  const networkRefreshSeqRef = useRef(0);
  const networkPingBusyRef = useRef(false);
  const networkBusyTweakIdsRef = useRef<Set<string>>(new Set());
  const networkRevertingAllRef = useRef(false);
  const networkFlushDnsBusyRef = useRef(false);
  const networkDnsPresetBusyRef = useRef(false);
  const externalUrlBusyRef = useRef(false);
  const externalUrlTimerRef = useRef<number | null>(null);
  const openDataDirBusyRef = useRef(false);
  const openDataDirTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const toastTimerRef = useRef<number | null>(null);
  const backupPrefsRef = useRef<BackupPrefs>(DEFAULT_BACKUP_PREFS);
  const autoBackupSessionAttemptedRef = useRef(false);
  const autoBackupInFlightRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    backupPrefsRef.current = backupPrefs;
  }, [backupPrefs]);

  useEffect(() => {
    nvidiaAppExeRef.current = nvidiaAppExe;
  }, [nvidiaAppExe]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (externalUrlTimerRef.current !== null) {
        window.clearTimeout(externalUrlTimerRef.current);
      }
      if (openDataDirTimerRef.current !== null) {
        window.clearTimeout(openDataDirTimerRef.current);
      }
    };
  }, []);

  const showToast = useCallback((success: boolean, message: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: createLogId(), success, message });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, TOAST_DURATION_MS);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const appendLog = useCallback(
    (
      action: string,
      durationMs: number,
      result: CommandResult,
      level?: ConsoleLogLevel
    ) => {
      const resolvedLevel: ConsoleLogLevel =
        level ??
        (!result.success
          ? "err"
          : result.stderr.trim().length > 0
            ? "warn"
            : "ok");
      const entry: ConsoleLogEntry = {
        id: createLogId(),
        timestamp: formatTime(new Date()),
        action,
        duration_ms: durationMs,
        level: resolvedLevel,
        result,
      };
      setLogs((prev) => {
        const next = [entry, ...prev];
        return next.length > MAX_LOGS ? next.slice(0, MAX_LOGS) : next;
      });
      if (resolvedLevel === "err") {
        setUnreadError(true);
        setDrawerOpen(true);
      }
    },
    []
  );

  const loadTweaks = useCallback(async () => {
    setTweaksLoading(true);
    try {
      const data = await getTweaks();
      if (mountedRef.current) {
        setTweaks(data);
      }
    } catch (error) {
      if (mountedRef.current) {
        appendLog("Загрузка списка твиков", 0, {
          success: false,
          stdout: "",
          stderr: toErrorMessage(error),
          executed_cmd: "get_tweaks",
        });
        showToast(false, "Не удалось обновить список твиков");
      }
    } finally {
      if (mountedRef.current) {
        setTweaksLoading(false);
      }
    }
  }, [appendLog, showToast]);

  const refreshNetworkSilent = useCallback(async () => {
    const seq = ++networkRefreshSeqRef.current;
    try {
      const overview = await getNetworkOverview();
      if (mountedRef.current && seq === networkRefreshSeqRef.current) {
        setNetworkOverview(overview);
      }
    } catch {
      // ignore silent background refresh failures
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let intervalId: number | null = null;

    const pollStats = async () => {
      if (pollInFlightRef.current || cancelled || document.hidden) return;
      pollInFlightRef.current = true;
      try {
        const next = await getSystemStats();
        if (cancelled) return;
        setStats(next);
        const ramPercent =
          next.ram_total_gb > 0
            ? Math.max(
                0,
                Math.min(100, (next.ram_used_gb / next.ram_total_gb) * 100)
              )
            : 0;
        const sample: TelemetrySample = {
          cpu: next.cpu_usage,
          ramPercent,
          ts: Date.now(),
        };
        setHistory((prev) => {
          const updated = [...prev, sample];
          return updated.length > MAX_HISTORY
            ? updated.slice(updated.length - MAX_HISTORY)
            : updated;
        });
      } catch {
        // avoid flooding the console during transient telemetry poll errors
      } finally {
        pollInFlightRef.current = false;
      }
    };

    const stopPolling = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };

    const startPolling = () => {
      if (cancelled || document.hidden || intervalId !== null) return;
      void pollStats();
      intervalId = window.setInterval(() => {
        void pollStats();
      }, POLL_INTERVAL_MS);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopPolling();
      } else {
        startPolling();
      }
    };

    startPolling();
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      cancelled = true;
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    void loadTweaks();
  }, [loadTweaks]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.glass = String(glass);
  }, [theme, glass]);

  useEffect(() => {
    void getAppVersion()
      .then((ver) => {
        if (mountedRef.current && ver) {
          setAppVersion(ver);
        }
      })
      .catch(() => {});
    void getUiPrefs()
      .then((prefs) => {
        if (mountedRef.current) {
          setTheme(prefs.theme === "light" ? "light" : "dark");
          setGlass(Boolean(prefs.glass));
        }
      })
      .catch(() => {});
    void getAiProviders()
      .then((list) => {
        if (mountedRef.current) {
          setAiProviders(list);
        }
      })
      .catch(() => {});
    void getAiConfig()
      .then((cfg) => {
        if (mountedRef.current) {
          setAiConfig(cfg);
        }
      })
      .catch(() => {});
    void getAiPowerPlanState()
      .then((st) => {
        if (mountedRef.current) {
          setPowerPlanState(st);
        }
      })
      .catch(() => {});
    setHardwareLoading(true);
    void getHardwareSpecs(false)
      .then((specs) => {
        if (mountedRef.current) {
          setHardware(specs);
        }
        return getCpuTopology();
      })
      .then((topo) => {
        if (mountedRef.current) {
          setCpuTopology(topo);
        }
      })
      .catch((error) => {
        if (mountedRef.current) {
          setHardwareError(toErrorMessage(error));
        }
      })
      .finally(() => {
        if (mountedRef.current) {
          setHardwareLoading(false);
        }
      });
    void getBackupPrefs()
      .then((prefs) => {
        if (mountedRef.current) {
          setBackupPrefs(prefs);
          backupPrefsRef.current = prefs;
        }
      })
      .catch(() => {});
    setBackupStatusLoading(true);
    void getBackupStatus()
      .then((status) => {
        if (mountedRef.current) {
          setBackupStatus(status);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (mountedRef.current) {
          setBackupStatusLoading(false);
        }
      });
    setNvidiaLoading(true);
    void getNvidiaStatus()
      .then((st) => {
        if (mountedRef.current) {
          setNvidiaStatus(st);
        }
      })
      .catch((error) => {
        const msg = toErrorMessage(error);
        if (mountedRef.current) {
          setNvidiaStatus({
            available: false,
            driver_version: null,
            driver_branch: null,
            status_message: msg,
            has_baseline: false,
            baseline_created_at: null,
            settings: [],
          });
          appendLog(
            "Чтение профиля NVIDIA DRS",
            0,
            {
              success: false,
              stdout: "",
              stderr: msg,
              executed_cmd: "get_nvidia_status",
            },
            "warn"
          );
        }
      })
      .finally(() => {
        if (mountedRef.current) {
          setNvidiaLoading(false);
        }
      });
    setNvidiaAppLoading(true);
    void getNvidiaAppPowerMode("cs2.exe")
      .then((appMode) => {
        if (mountedRef.current && nvidiaAppExeRef.current === "cs2.exe") {
          setNvidiaAppPower(appMode);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (mountedRef.current) {
          setNvidiaAppLoading(false);
        }
      });
    setDiagnosticsLoading(true);
    void runSystemDiagnostics()
      .then((diag) => {
        if (mountedRef.current) {
          setDiagnostics(diag);
        }
      })
      .catch((error) => {
        if (mountedRef.current) {
          setDiagnosticsError(toErrorMessage(error));
        }
      })
      .finally(() => {
        if (mountedRef.current) {
          setDiagnosticsLoading(false);
        }
      });
    const startupNetSeq = ++networkRefreshSeqRef.current;
    void getNetworkOverview()
      .then((overview) => {
        if (mountedRef.current && startupNetSeq === networkRefreshSeqRef.current) {
          setNetworkOverview(overview);
        }
      })
      .catch(() => {});
  }, []);

  const handleOpenDrawer = useCallback(() => {
    setDrawerOpen(true);
    setUnreadError(false);
  }, []);

  const handleToggleDrawer = useCallback(() => {
    setDrawerOpen((prev) => {
      const next = !prev;
      if (next) {
        setUnreadError(false);
      }
      return next;
    });
  }, []);

  const refreshBackupStatus = useCallback(async () => {
    setBackupStatusLoading(true);
    try {
      const status = await getBackupStatus();
      if (mountedRef.current) {
        setBackupStatus(status);
      }
    } catch (error) {
      if (mountedRef.current) {
        appendLog("Проверка статуса восстановления", 0, {
          success: false,
          stdout: "",
          stderr: toErrorMessage(error),
          executed_cmd: "get_backup_status",
        });
      }
    } finally {
      if (mountedRef.current) {
        setBackupStatusLoading(false);
      }
    }
  }, [appendLog]);

  const ensureAutoBackup = useCallback(
    async (trigger: AutoBackupTrigger): Promise<void> => {
      if (autoBackupInFlightRef.current) {
        await autoBackupInFlightRef.current;
        return;
      }

      const prefsSnapshot = backupPrefsRef.current;
      if (
        !shouldRunAutoBackup(
          trigger,
          prefsSnapshot,
          autoBackupSessionAttemptedRef.current
        )
      ) {
        return;
      }

      const task = (async () => {
        autoBackupSessionAttemptedRef.current = true;
        const start = performance.now();
        try {
          const res = await createRestorePoint("ForceOpti Auto Backup");
          const durationMs = performance.now() - start;
          const logLevel = classifyRestorePointLogLevel(res);
          appendLog(
            "Авто-бэкап: точка восстановления",
            durationMs,
            {
              success: res.success,
              stdout: res.stdout || (res.success ? res.message_ru : ""),
              stderr: res.success ? "" : res.message_ru || res.stderr,
              executed_cmd: res.executed_cmd,
            },
            logLevel
          );

          if (shouldRecordBackupTimestamp(res)) {
            const nextPrefs: BackupPrefs = {
              ...backupPrefsRef.current,
              last_auto_backup_at: res.created_at ?? new Date().toISOString(),
            };
            backupPrefsRef.current = nextPrefs;
            if (mountedRef.current) {
              setBackupPrefs(nextPrefs);
            }
            void saveBackupPrefs(nextPrefs).catch(() => {});
            void refreshBackupStatus();
          }
        } catch (error) {
          const durationMs = performance.now() - start;
          appendLog(
            "Авто-бэкап: точка восстановления",
            durationMs,
            {
              success: false,
              stdout: "",
              stderr: toErrorMessage(error),
              executed_cmd:
                "Checkpoint-Computer -Description 'ForceOpti Auto Backup' -RestorePointType 'MODIFY_SETTINGS'",
            },
            "warn"
          );
        }
      })();

      autoBackupInFlightRef.current = task;
      try {
        await task;
      } finally {
        autoBackupInFlightRef.current = null;
      }
    },
    [appendLog, refreshBackupStatus]
  );

  const handleToggleTweak = useCallback(
    async (tweak: TweakWithStatus) => {
      if (
        tweak.kind !== "toggle" ||
        busyTweakIdsRef.current.has(tweak.id) ||
        presetRunningRef.current
      ) {
        return;
      }

      busyTweakIdsRef.current.add(tweak.id);
      setBusyTweakIds((prev) => {
        const next = new Set(prev);
        next.add(tweak.id);
        return next;
      });

      const isReverting = tweak.enabled;
      const actionLabel = isReverting
        ? `Откат: ${tweak.title}`
        : `Применение: ${tweak.title}`;
      const start = performance.now();

      try {
        if (!isReverting) {
          await ensureAutoBackup("tweak");
        }
        const result = isReverting
          ? await revertTweak(tweak.id)
          : await applyTweak(tweak.id);
        const durationMs = performance.now() - start;

        appendLog(actionLabel, durationMs, result);
        if (result.success) {
          showToast(
            true,
            isReverting ? `Откачено: ${tweak.title}` : `Применено: ${tweak.title}`
          );
        } else {
          showToast(false, `Ошибка команды: ${tweak.title}`);
        }
      } catch (error) {
        const durationMs = performance.now() - start;
        appendLog(actionLabel, durationMs, {
          success: false,
          stdout: "",
          stderr: toErrorMessage(error),
          executed_cmd: isReverting ? tweak.revert_cmd : tweak.apply_cmd,
        });
        showToast(false, `Ошибка команды: ${tweak.title}`);
      } finally {
        await loadTweaks();
        busyTweakIdsRef.current.delete(tweak.id);
        if (mountedRef.current) {
          setBusyTweakIds((prev) => {
            const next = new Set(prev);
            next.delete(tweak.id);
            return next;
          });
        }
      }
    },
    [appendLog, ensureAutoBackup, loadTweaks, showToast]
  );

  const handleRunActionTweak = useCallback(
    async (tweak: TweakWithStatus) => {
      if (
        tweak.kind !== "action" ||
        busyTweakIdsRef.current.has(tweak.id) ||
        presetRunningRef.current
      ) {
        return;
      }

      busyTweakIdsRef.current.add(tweak.id);
      setBusyTweakIds((prev) => {
        const next = new Set(prev);
        next.add(tweak.id);
        return next;
      });

      const actionLabel = `Действие: ${tweak.title}`;
      const start = performance.now();

      try {
        await ensureAutoBackup(
          tweak.category === "Cleanup" ? "cleanup" : "tweak"
        );
        const result = await applyTweak(tweak.id);
        const durationMs = performance.now() - start;
        appendLog(actionLabel, durationMs, result);

        const rawText = result.success
          ? result.stdout || "Выполнено"
          : result.stderr || "Ошибка выполнения";
        const compactLine =
          rawText
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .pop() ?? rawText;

        if (mountedRef.current) {
          setActionResults((prev) => ({
            ...prev,
            [tweak.id]: { success: result.success, text: compactLine },
          }));
        }

        if (result.success) {
          showToast(true, `${tweak.title}: ${compactLine}`);
        } else {
          showToast(false, `Ошибка команды: ${tweak.title}`);
        }
      } catch (error) {
        const durationMs = performance.now() - start;
        const message = toErrorMessage(error);
        appendLog(actionLabel, durationMs, {
          success: false,
          stdout: "",
          stderr: message,
          executed_cmd: tweak.apply_cmd,
        });
        if (mountedRef.current) {
          setActionResults((prev) => ({
            ...prev,
            [tweak.id]: { success: false, text: message },
          }));
        }
        showToast(false, `Ошибка команды: ${tweak.title}`);
      } finally {
        busyTweakIdsRef.current.delete(tweak.id);
        if (mountedRef.current) {
          setBusyTweakIds((prev) => {
            const next = new Set(prev);
            next.delete(tweak.id);
            return next;
          });
        }
      }
    },
    [appendLog, ensureAutoBackup, showToast]
  );

  const handleApplySafePreset = useCallback(async () => {
    if (presetRunningRef.current || busyTweakIdsRef.current.size > 0) return;

    const hasUnchecked = tweaks.some(
      (t) => t.kind === "toggle" && !t.status_checked
    );
    if (hasUnchecked) {
      showToast(false, "Требуется сканирование состояния твиков");
      return;
    }

    const targets = tweaks.filter(
      (t) =>
        t.kind === "toggle" &&
        t.risk === "safe" &&
        !t.enabled &&
        !skippedSafeIds.has(t.id)
    );
    if (targets.length === 0) return;

    presetRunningRef.current = true;
    let succeeded = 0;

    try {
      await ensureAutoBackup("tweak");
      for (let i = 0; i < targets.length; i += 1) {
        if (!mountedRef.current) break;
        const tweak = targets[i];
        setPresetProgress({ mode: "safe", current: i + 1, total: targets.length });
        busyTweakIdsRef.current.add(tweak.id);
        setBusyTweakIds((prev) => {
          const next = new Set(prev);
          next.add(tweak.id);
          return next;
        });

        const actionLabel = `Safe-пресет: ${tweak.title}`;
        const start = performance.now();

        try {
          const result = await applyTweak(tweak.id);
          const durationMs = performance.now() - start;
          appendLog(actionLabel, durationMs, result);
          if (result.success) {
            succeeded += 1;
            if (result.stderr.includes("DRIFT") && mountedRef.current) {
              setSkippedSafeIds((prev) => {
                const next = new Set(prev);
                next.add(tweak.id);
                return next;
              });
            }
          }
        } catch (error) {
          const durationMs = performance.now() - start;
          appendLog(actionLabel, durationMs, {
            success: false,
            stdout: "",
            stderr: toErrorMessage(error),
            executed_cmd: tweak.apply_cmd,
          });
        } finally {
          busyTweakIdsRef.current.delete(tweak.id);
          if (mountedRef.current) {
            setBusyTweakIds((prev) => {
              const next = new Set(prev);
              next.delete(tweak.id);
              return next;
            });
          }
        }
      }

      await loadTweaks();
      if (mountedRef.current) {
        showToast(
          succeeded === targets.length,
          `Safe-пресет: применено ${succeeded} из ${targets.length}`
        );
      }
    } finally {
      presetRunningRef.current = false;
      if (mountedRef.current) {
        setPresetProgress(null);
      }
    }
  }, [appendLog, ensureAutoBackup, loadTweaks, showToast, skippedSafeIds, tweaks]);

  const handleRevertAll = useCallback(async () => {
    if (
      presetRunningRef.current ||
      networkRevertingAllRef.current ||
      busyTweakIdsRef.current.size > 0 ||
      networkBusyTweakIdsRef.current.size > 0
    ) {
      return;
    }

    const tweakTargets = tweaks.filter(
      (t) =>
        t.kind === "toggle" &&
        t.enabled &&
        t.applied_by_app &&
        !t.is_pre_existing
    );

    let currentNetOverview = networkOverview;
    if (!currentNetOverview) {
      try {
        currentNetOverview = await getNetworkOverview();
        if (mountedRef.current) {
          setNetworkOverview(currentNetOverview);
        }
      } catch {
        currentNetOverview = null;
      }
    }

    const networkTargets = (currentNetOverview?.tweaks ?? []).filter(
      (t) => t.enabled && t.applied_by_app && !t.is_pre_existing
    );

    const totalTargets = tweakTargets.length + networkTargets.length;
    if (totalTargets === 0) return;

    presetRunningRef.current = true;
    let succeeded = 0;
    let stepIndex = 0;

    try {
      for (const tweak of tweakTargets) {
        if (!mountedRef.current) break;
        stepIndex += 1;
        setPresetProgress({
          mode: "revert",
          current: stepIndex,
          total: totalTargets,
        });
        busyTweakIdsRef.current.add(tweak.id);
        setBusyTweakIds((prev) => {
          const next = new Set(prev);
          next.add(tweak.id);
          return next;
        });

        const actionLabel = `Откат всего: ${tweak.title}`;
        const start = performance.now();

        try {
          const result = await revertTweak(tweak.id);
          const durationMs = performance.now() - start;
          appendLog(actionLabel, durationMs, result);
          if (result.success) {
            succeeded += 1;
          }
        } catch (error) {
          const durationMs = performance.now() - start;
          appendLog(actionLabel, durationMs, {
            success: false,
            stdout: "",
            stderr: toErrorMessage(error),
            executed_cmd: tweak.revert_cmd,
          });
        } finally {
          busyTweakIdsRef.current.delete(tweak.id);
          if (mountedRef.current) {
            setBusyTweakIds((prev) => {
              const next = new Set(prev);
              next.delete(tweak.id);
              return next;
            });
          }
        }
      }

      for (const netTweak of networkTargets) {
        if (!mountedRef.current) break;
        stepIndex += 1;
        setPresetProgress({
          mode: "revert",
          current: stepIndex,
          total: totalTargets,
        });
        networkBusyTweakIdsRef.current.add(netTweak.id);
        setNetworkBusyTweakIds((prev) => {
          const next = new Set(prev);
          next.add(netTweak.id);
          return next;
        });

        const actionLabel = `Откат всего (Сеть): ${netTweak.title}`;
        const start = performance.now();

        try {
          const result = await revertNetworkTweak(netTweak.id);
          const durationMs = performance.now() - start;
          appendLog(actionLabel, durationMs, result);
          if (result.success) {
            succeeded += 1;
          }
        } catch (error) {
          const durationMs = performance.now() - start;
          appendLog(actionLabel, durationMs, {
            success: false,
            stdout: "",
            stderr: toErrorMessage(error),
            executed_cmd: netTweak.revert_cmd,
          });
        } finally {
          networkBusyTweakIdsRef.current.delete(netTweak.id);
          if (mountedRef.current) {
            setNetworkBusyTweakIds((prev) => {
              const next = new Set(prev);
              next.delete(netTweak.id);
              return next;
            });
          }
        }
      }

      await Promise.all([loadTweaks(), refreshNetworkSilent()]);
      if (mountedRef.current) {
        showToast(
          succeeded === totalTargets,
          `Откат завершён: ${succeeded} из ${totalTargets}`
        );
      }
    } finally {
      presetRunningRef.current = false;
      if (mountedRef.current) {
        setPresetProgress(null);
      }
    }
  }, [
    appendLog,
    loadTweaks,
    networkOverview,
    refreshNetworkSilent,
    showToast,
    tweaks,
  ]);

  const handleRescanSystem = useCallback(async () => {
    if (tweaksLoadingRef.current) return;
    tweaksLoadingRef.current = true;
    setTweaksLoading(true);
    const start = performance.now();
    try {
      const data = await rescanSystem();
      const durationMs = performance.now() - start;
      if (mountedRef.current) {
        setTweaks(data);
        setSkippedSafeIds(new Set());
        void refreshNetworkSilent();
        appendLog("Сканирование ПК", durationMs, {
          success: true,
          stdout: `Проверено твиков: ${data.length}`,
          stderr: "",
          executed_cmd: "rescan_system",
        });
        showToast(true, "Сканирование системы завершено");
      }
    } catch (error) {
      const durationMs = performance.now() - start;
      if (mountedRef.current) {
        appendLog("Сканирование ПК", durationMs, {
          success: false,
          stdout: "",
          stderr: toErrorMessage(error),
          executed_cmd: "rescan_system",
        });
        showToast(false, "Не удалось просканировать систему");
      }
    } finally {
      tweaksLoadingRef.current = false;
      if (mountedRef.current) {
        setTweaksLoading(false);
      }
    }
  }, [appendLog, refreshNetworkSilent, showToast]);

  const handleRefreshBaseline = useCallback(async () => {
    if (tweaksLoadingRef.current || presetRunningRef.current) return;
    tweaksLoadingRef.current = true;
    setTweaksLoading(true);
    const start = performance.now();
    try {
      const data = await refreshBaseline();
      const durationMs = performance.now() - start;
      if (mountedRef.current) {
        setTweaks(data);
        setSkippedSafeIds(new Set());
        void refreshNetworkSilent();
        const preCount = data.filter((t) => t.is_pre_existing).length;
        appendLog("Обновление базового снимка", durationMs, {
          success: true,
          stdout: `Зафиксировано исходно активных твиков: ${preCount}`,
          stderr: "",
          executed_cmd: "refresh_baseline",
        });
        showToast(true, `Базовый снимок обновлён (${preCount} активных)`);
      }
    } catch (error) {
      const durationMs = performance.now() - start;
      if (mountedRef.current) {
        appendLog("Обновление базового снимка", durationMs, {
          success: false,
          stdout: "",
          stderr: toErrorMessage(error),
          executed_cmd: "refresh_baseline",
        });
        showToast(false, "Не удалось обновить базовый снимок");
      }
    } finally {
      tweaksLoadingRef.current = false;
      if (mountedRef.current) {
        setTweaksLoading(false);
      }
    }
  }, [appendLog, refreshNetworkSilent, showToast]);

  const handleSaveAiConfig = useCallback(
    async (config: AiConfig): Promise<boolean> => {
      try {
        await saveAiConfig(config);
        if (mountedRef.current) {
          setAiConfig(config);
          showToast(true, "Настройки AI API сохранены");
        }
        return true;
      } catch (error) {
        if (mountedRef.current) {
          appendLog("Сохранение AI Config", 0, {
            success: false,
            stdout: "",
            stderr: toErrorMessage(error),
            executed_cmd: "save_ai_config",
          });
          showToast(false, "Не удалось сохранить AI Config");
        }
        return false;
      }
    },
    [appendLog, showToast]
  );

  const handleTestAiConnection = useCallback(
    async (config: AiConfig): Promise<AiConnectionTestResult> => {
      const start = performance.now();
      const res = await testAiConnection(config);
      const durationMs = performance.now() - start;
      appendLog(`Проверка AI API (${config.provider_id})`, durationMs, {
        success: res.ok,
        stdout: res.ok ? `${res.message} · ${res.latency_ms} ms` : "",
        stderr: res.ok ? "" : res.message,
        executed_cmd: `test_ai_connection(${config.provider_id}, ${config.model})`,
      });
      return res;
    },
    [appendLog]
  );

  const handleFetchProviderModels = useCallback(
    async (config: AiConfig, onlyFree: boolean): Promise<string[]> => {
      const start = performance.now();
      try {
        const models = await fetchProviderModels(config, onlyFree);
        const durationMs = performance.now() - start;
        appendLog(`Загрузка моделей (${config.provider_id})`, durationMs, {
          success: true,
          stdout: `Загружено моделей: ${models.length}`,
          stderr: "",
          executed_cmd: `fetch_provider_models(${config.provider_id}, only_free=${onlyFree})`,
        });
        return models;
      } catch (error) {
        const durationMs = performance.now() - start;
        const msg = toErrorMessage(error);
        appendLog(`Загрузка моделей (${config.provider_id})`, durationMs, {
          success: false,
          stdout: "",
          stderr: msg,
          executed_cmd: `fetch_provider_models(${config.provider_id}, only_free=${onlyFree})`,
        });
        throw error;
      }
    },
    [appendLog]
  );

  const handleOpenExternalUrl = useCallback(
    async (url: string): Promise<void> => {
      if (externalUrlBusyRef.current) return;
      externalUrlBusyRef.current = true;
      try {
        await openExternalUrl(url);
      } catch (error) {
        showToast(false, toErrorMessage(error));
      } finally {
        if (externalUrlTimerRef.current !== null) {
          window.clearTimeout(externalUrlTimerRef.current);
        }
        externalUrlTimerRef.current = window.setTimeout(() => {
          externalUrlBusyRef.current = false;
          externalUrlTimerRef.current = null;
        }, EXTERNAL_ACTION_COOLDOWN_MS);
      }
    },
    [showToast]
  );

  const handleOpenDataDir = useCallback(async (): Promise<void> => {
    if (openDataDirBusyRef.current) return;
    openDataDirBusyRef.current = true;
    try {
      await openDataDir();
    } catch (error) {
      const msg = toErrorMessage(error);
      appendLog(
        "Открытие папки данных",
        0,
        {
          success: false,
          stdout: "",
          stderr: msg,
          executed_cmd: "open_data_dir",
        },
        "warn"
      );
      showToast(false, msg);
    } finally {
      if (openDataDirTimerRef.current !== null) {
        window.clearTimeout(openDataDirTimerRef.current);
      }
      openDataDirTimerRef.current = window.setTimeout(() => {
        openDataDirBusyRef.current = false;
        openDataDirTimerRef.current = null;
      }, EXTERNAL_ACTION_COOLDOWN_MS);
    }
  }, [appendLog, showToast]);

  const handleAnalyzeProcesses = useCallback(async () => {
    if (cleanerBusyRef.current) return;
    cleanerBusyRef.current = true;
    setCleanerAnalyzing(true);
    setCleanerError(null);
    const start = performance.now();

    try {
      const result = await analyzeProcesses(cleanerMode);
      const durationMs = performance.now() - start;
      if (mountedRef.current) {
        setCleanerAnalysis(result);
        const defaultSelected = new Set<string>(
          result.recommendations
            .filter((item) => item.verdict === "safe_kill")
            .map((item) => item.name)
        );
        setSelectedProcessNames(defaultSelected);
        appendLog(
          `Анализ процессов (${cleanerMode === "ai" ? "AI" : "Offline"})`,
          durationMs,
          {
            success: true,
            stdout: result.summary_note,
            stderr: "",
            executed_cmd: `analyze_processes(${cleanerMode})`,
          }
        );
      }
    } catch (error) {
      const durationMs = performance.now() - start;
      const msg = toErrorMessage(error);
      if (mountedRef.current) {
        setCleanerError(msg);
        appendLog(
          `Анализ процессов (${cleanerMode === "ai" ? "AI" : "Offline"})`,
          durationMs,
          {
            success: false,
            stdout: "",
            stderr: msg,
            executed_cmd: `analyze_processes(${cleanerMode})`,
          }
        );
      }
    } finally {
      cleanerBusyRef.current = false;
      if (mountedRef.current) {
        setCleanerAnalyzing(false);
      }
    }
  }, [appendLog, cleanerMode]);

  const handleToggleProcessSelect = useCallback((name: string) => {
    setSelectedProcessNames((prev) => {
      const next = new Set(prev);
      if (next.has(name)) {
        next.delete(name);
      } else {
        next.add(name);
      }
      return next;
    });
  }, []);

  const handleToggleProcessSelectAll = useCallback(() => {
    if (!cleanerAnalysis) return;
    const allNames = cleanerAnalysis.recommendations.map((r) => r.name);
    setSelectedProcessNames((prev) => {
      if (allNames.length > 0 && prev.size === allNames.length) {
        return new Set();
      }
      return new Set(allNames);
    });
  }, [cleanerAnalysis]);

  const handleKillSelectedProcesses =
    useCallback(async (): Promise<KillProcessesResult | null> => {
      if (
        cleanerBusyRef.current ||
        selectedProcessNames.size === 0 ||
        !cleanerAnalysis
      ) {
        return null;
      }

      const targets: KillProcessTarget[] = [];
      const selectedNamesList: string[] = [];
      for (const rec of cleanerAnalysis.recommendations) {
        if (!selectedProcessNames.has(rec.name)) continue;
        selectedNamesList.push(rec.name);
        for (const pid of rec.pids) {
          targets.push({ pid, name: rec.name });
        }
      }
      if (targets.length === 0) {
        return null;
      }

      cleanerBusyRef.current = true;
      setCleanerKilling(true);
      const start = performance.now();

      try {
        await ensureAutoBackup("cleanup");
        const res = await killSelectedProcesses(targets);
        const durationMs = performance.now() - start;
        const hasKilled = res.killed_pids_count > 0;
        const hasFailed = res.failed_names.length > 0;
        const logLevel: ConsoleLogLevel =
          hasKilled && hasFailed
            ? "warn"
            : !hasKilled && hasFailed
              ? "err"
              : "ok";
        appendLog(
          "AI Process Cleaner",
          durationMs,
          {
            success: !hasFailed,
            stdout: res.log_summary,
            stderr: hasFailed
              ? `Не удалось завершить: ${res.failed_names.join(", ")}. Часть процессов могла быть защищена системой или перезапущена родительским приложением.`
              : "",
            executed_cmd: `kill_selected_processes(${selectedNamesList.join(", ")}, pids=${targets.length})`,
          },
          logLevel
        );

        if (mountedRef.current) {
          const killedSet = new Set(
            res.killed_names.map((n) => n.toLowerCase())
          );
          setCleanerAnalysis((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              recommendations: prev.recommendations.filter(
                (r) => !killedSet.has(r.name.toLowerCase())
              ),
            };
          });
          setSelectedProcessNames(new Set());
          showToast(res.killed_pids_count > 0, res.log_summary);
        }
        return res;
      } catch (error) {
        const durationMs = performance.now() - start;
        const msg = toErrorMessage(error);
        appendLog("AI Process Cleaner", durationMs, {
          success: false,
          stdout: "",
          stderr: msg,
          executed_cmd: `kill_selected_processes(${selectedNamesList.join(", ")}, pids=${targets.length})`,
        });
        showToast(false, "Ошибка завершения процессов");
        return null;
      } finally {
        cleanerBusyRef.current = false;
        if (mountedRef.current) {
          setCleanerKilling(false);
        }
      }
    }, [
      appendLog,
      cleanerAnalysis,
      ensureAutoBackup,
      selectedProcessNames,
      showToast,
    ]);

  const handleRestartAsAdmin = useCallback(async () => {
    if (restartBusyRef.current || stats.is_admin) return;
    restartBusyRef.current = true;
    setRestartBusy(true);
    const start = performance.now();

    try {
      await restartAsAdmin();
    } catch (error) {
      const durationMs = performance.now() - start;
      const message = toErrorMessage(error);
      appendLog("Перезапуск от имени администратора", durationMs, {
        success: false,
        stdout: "",
        stderr: message,
        executed_cmd: "ShellExecuteW('runas', current_exe)",
      });
      showToast(false, "Не удалось перезапустить от имени администратора");
    } finally {
      restartBusyRef.current = false;
      if (mountedRef.current) {
        setRestartBusy(false);
      }
    }
  }, [appendLog, showToast, stats.is_admin]);

  const handleCreateRestorePoint = useCallback(async () => {
    if (restoreBusyRef.current) return;
    restoreBusyRef.current = true;
    setRestoreBusy(true);

    const label = formatRestoreLabel(new Date());
    const actionLabel = `Точка восстановления: ${label}`;
    const start = performance.now();

    try {
      const result = await createRestorePoint(label);
      const durationMs = performance.now() - start;
      const logLevel = classifyRestorePointLogLevel(result);
      appendLog(
        actionLabel,
        durationMs,
        {
          success: result.success,
          stdout: result.stdout || (result.success ? result.message_ru : ""),
          stderr: result.success ? "" : result.message_ru || result.stderr,
          executed_cmd: result.executed_cmd,
        },
        logLevel
      );
      if (shouldRecordBackupTimestamp(result)) {
        const nextPrefs: BackupPrefs = {
          ...backupPrefsRef.current,
          last_auto_backup_at: result.created_at ?? new Date().toISOString(),
        };
        backupPrefsRef.current = nextPrefs;
        if (mountedRef.current) {
          setBackupPrefs(nextPrefs);
        }
        void saveBackupPrefs(nextPrefs).catch(() => {});
        void refreshBackupStatus();
      }
      if (result.success) {
        showToast(true, "Точка восстановления создана");
      } else {
        showToast(false, result.message_ru || "Точка восстановления не создана");
      }
    } catch (error) {
      const durationMs = performance.now() - start;
      appendLog(
        actionLabel,
        durationMs,
        {
          success: false,
          stdout: "",
          stderr: toErrorMessage(error),
          executed_cmd: `Checkpoint-Computer -Description '${label}' -RestorePointType 'MODIFY_SETTINGS'`,
        },
        "warn"
      );
      showToast(false, "Не удалось создать точку восстановления");
    } finally {
      restoreBusyRef.current = false;
      if (mountedRef.current) {
        setRestoreBusy(false);
      }
    }
  }, [appendLog, refreshBackupStatus, showToast]);

  const handleUpdateBackupPrefs = useCallback(
    (patch: Partial<BackupPrefs>) => {
      const next: BackupPrefs = {
        ...backupPrefsRef.current,
        ...patch,
      };
      backupPrefsRef.current = next;
      setBackupPrefs(next);
      void saveBackupPrefs(next).catch((error) => {
        showToast(false, toErrorMessage(error));
      });
    },
    [showToast]
  );

  const handleOpenSystemRestore = useCallback(async () => {
    try {
      await openSystemRestore();
    } catch (error) {
      const msg = toErrorMessage(error);
      appendLog(
        "Открытие восстановления Windows",
        0,
        {
          success: false,
          stdout: "",
          stderr: msg,
          executed_cmd: "rstrui.exe",
        },
        "warn"
      );
      showToast(false, msg);
    }
  }, [appendLog, showToast]);

  const handleClearLogs = useCallback(() => {
    setLogs([]);
    setUnreadError(false);
  }, []);

  const handleChangeTheme = useCallback(
    (nextTheme: UiTheme) => {
      setTheme(nextTheme);
      void saveUiPrefs({ theme: nextTheme, glass }).catch((error) => {
        showToast(false, toErrorMessage(error));
      });
    },
    [glass, showToast]
  );

  const handleToggleGlass = useCallback(
    (nextGlass: boolean) => {
      setGlass(nextGlass);
      void saveUiPrefs({ theme, glass: nextGlass }).catch((error) => {
        showToast(false, toErrorMessage(error));
      });
    },
    [showToast, theme]
  );

  const handleToggleWinterTheme = useCallback((nextEnabled: boolean) => {
    setWinterTheme(nextEnabled);
    try {
      window.localStorage.setItem(
        WINTER_THEME_STORAGE_KEY,
        String(nextEnabled)
      );
    } catch {
      // ignore storage restrictions
    }
  }, []);

  const handleToggleLogoSnowflake = useCallback((nextEnabled: boolean) => {
    setShowLogoSnowflake(nextEnabled);
    try {
      window.localStorage.setItem(
        LOGO_SNOWFLAKE_STORAGE_KEY,
        String(nextEnabled)
      );
    } catch {
      // ignore storage restrictions
    }
  }, []);

  const handleRefreshHardware = useCallback(async () => {
    if (hardwareLoadingRef.current) return;
    hardwareLoadingRef.current = true;
    setHardwareLoading(true);
    setHardwareError(null);
    const start = performance.now();
    try {
      const specs = await getHardwareSpecs(true);
      const durationMs = performance.now() - start;
      if (mountedRef.current) {
        setHardware(specs);
        void getCpuTopology()
          .then((topo) => {
            if (mountedRef.current) setCpuTopology(topo);
          })
          .catch(() => {});
        appendLog("Паспорт железа", durationMs, {
          success: true,
          stdout: `${specs.device_type} · ${specs.cpu.name} · ${specs.ram.total_gb.toFixed(1)} GB`,
          stderr: "",
          executed_cmd: "get_hardware_specs(force_refresh=true)",
        });
      }
    } catch (error) {
      const durationMs = performance.now() - start;
      const msg = toErrorMessage(error);
      if (mountedRef.current) {
        setHardwareError(msg);
        appendLog("Паспорт железа", durationMs, {
          success: false,
          stdout: "",
          stderr: msg,
          executed_cmd: "get_hardware_specs(force_refresh=true)",
        });
      }
    } finally {
      hardwareLoadingRef.current = false;
      if (mountedRef.current) {
        setHardwareLoading(false);
      }
    }
  }, [appendLog]);

  const handleRunDiagnostics = useCallback(async () => {
    if (diagnosticsLoadingRef.current) return;
    diagnosticsLoadingRef.current = true;
    void getBackupPrefs()
      .then((prefs) => {
        if (mountedRef.current) {
          setBackupPrefs(prefs);
          backupPrefsRef.current = prefs;
        }
      })
      .catch(() => {});
    setBackupStatusLoading(true);
    void getBackupStatus()
      .then((status) => {
        if (mountedRef.current) {
          setBackupStatus(status);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (mountedRef.current) {
          setBackupStatusLoading(false);
        }
      });
    setDiagnosticsLoading(true);
    setDiagnosticsError(null);
    const start = performance.now();
    try {
      const diag = await runSystemDiagnostics();
      const durationMs = performance.now() - start;
      if (mountedRef.current) {
        setDiagnostics(diag);
        appendLog(
          "Диагностика тормозов",
          durationMs,
          {
            success: true,
            stdout: `ОК: ${diag.ok_count}, Есть запас: ${diag.warn_count}, Н/Д: ${diag.na_count}`,
            stderr: "",
            executed_cmd: "run_system_diagnostics",
          },
          diag.warn_count > 0 ? "warn" : "ok"
        );
      }
    } catch (error) {
      const durationMs = performance.now() - start;
      const msg = toErrorMessage(error);
      if (mountedRef.current) {
        setDiagnosticsError(msg);
        appendLog("Диагностика тормозов", durationMs, {
          success: false,
          stdout: "",
          stderr: msg,
          executed_cmd: "run_system_diagnostics",
        });
      }
    } finally {
      diagnosticsLoadingRef.current = false;
      if (mountedRef.current) {
        setDiagnosticsLoading(false);
      }
    }
  }, [appendLog]);

  const handleVerifyTweaks = useCallback(async () => {
    if (
      tweaksVerifyingRef.current ||
      tweaksLoadingRef.current ||
      presetRunningRef.current
    ) {
      return;
    }
    tweaksVerifyingRef.current = true;
    setTweaksVerifying(true);
    const start = performance.now();
    try {
      const data = await verifyTweaks();
      const durationMs = performance.now() - start;
      if (mountedRef.current) {
        setTweaks(data);
        const toggles = data.filter((t) => t.kind === "toggle");
        const verifiedCount = toggles.filter(
          (t) => t.verify_status === "VERIFIED"
        ).length;
        const drift = toggles.filter((t) => t.verify_status === "DRIFT").length;
        const preCount = toggles.filter(
          (t) => t.verify_status === "PRE_EXISTING"
        ).length;
        const summary = `VERIFIED: ${verifiedCount}, DRIFT: ${drift}, PRE-EXISTING: ${preCount}`;
        appendLog(
          "Проверка твиков",
          durationMs,
          {
            success: drift === 0,
            stdout: summary,
            stderr:
              drift > 0 ? `Обнаружен дрейф настроек в системе: ${drift}` : "",
            executed_cmd: "verify_tweaks",
          },
          drift > 0 ? "warn" : "ok"
        );
        showToast(
          drift === 0,
          drift > 0
            ? `Проверка: обнаружен дрейф (${drift})`
            : `Проверка: подтверждено (${verifiedCount} активно)`
        );
      }
    } catch (error) {
      const durationMs = performance.now() - start;
      const msg = toErrorMessage(error);
      if (mountedRef.current) {
        appendLog("Проверка твиков", durationMs, {
          success: false,
          stdout: "",
          stderr: msg,
          executed_cmd: "verify_tweaks",
        });
        showToast(false, "Не удалось выполнить проверку");
      }
    } finally {
      tweaksVerifyingRef.current = false;
      if (mountedRef.current) {
        setTweaksVerifying(false);
      }
    }
  }, [appendLog, showToast]);

  const handleProposeOfflinePowerPlan = useCallback(
    async (goal: PowerPlanGoal) => {
      if (powerPlanBusyRef.current) return;
      powerPlanBusyRef.current = true;
      setPowerPlanBusy(true);
      setPowerPlanError(null);
      const start = performance.now();
      try {
        const proposal = await proposeOfflinePowerPlan(goal);
        const durationMs = performance.now() - start;
        if (mountedRef.current) {
          setPowerPlanProposal(proposal);
          if (proposal.topology) {
            setCpuTopology(proposal.topology);
          }
          const warnText = proposal.warnings?.join(" ") ?? "";
          appendLog(
            `Офлайн-план питания (${goal})`,
            durationMs,
            {
              success: true,
              stdout: `${proposal.plan_name} · параметров: ${proposal.changes.length}`,
              stderr: warnText,
              executed_cmd: `propose_offline_power_plan(${goal})`,
            },
            warnText ? "warn" : "ok"
          );
        }
      } catch (error) {
        const durationMs = performance.now() - start;
        const msg = toErrorMessage(error);
        if (mountedRef.current) {
          setPowerPlanError(msg);
          appendLog(`Офлайн-план питания (${goal})`, durationMs, {
            success: false,
            stdout: "",
            stderr: msg,
            executed_cmd: `propose_offline_power_plan(${goal})`,
          });
        }
      } finally {
        powerPlanBusyRef.current = false;
        if (mountedRef.current) {
          setPowerPlanBusy(false);
        }
      }
    },
    [appendLog]
  );

  const handleProposePowerPlan = useCallback(
    async (goal: PowerPlanGoal, comment: string) => {
      if (powerPlanBusyRef.current) return;
      powerPlanBusyRef.current = true;
      setPowerPlanBusy(true);
      setPowerPlanError(null);
      const start = performance.now();
      try {
        const proposal = await proposeAiPowerPlan(goal, comment);
        const durationMs = performance.now() - start;
        if (mountedRef.current) {
          setPowerPlanProposal(proposal);
          if (proposal.topology) {
            setCpuTopology(proposal.topology);
          }
          const warnText = proposal.warnings?.join(" ") ?? "";
          appendLog(
            `AI Power Plan (${goal})`,
            durationMs,
            {
              success: true,
              stdout: `${proposal.plan_name} · параметров: ${proposal.changes.length}`,
              stderr: warnText,
              executed_cmd: `propose_ai_power_plan(${goal})`,
            },
            warnText ? "warn" : "ok"
          );
        }
      } catch (error) {
        const durationMs = performance.now() - start;
        const msg = toErrorMessage(error);
        if (mountedRef.current) {
          setPowerPlanError(msg);
          appendLog(`AI Power Plan (${goal})`, durationMs, {
            success: false,
            stdout: "",
            stderr: msg,
            executed_cmd: `propose_ai_power_plan(${goal})`,
          });
        }
      } finally {
        powerPlanBusyRef.current = false;
        if (mountedRef.current) {
          setPowerPlanBusy(false);
        }
      }
    },
    [appendLog]
  );

  const handleApplyPowerPlan = useCallback(
    async (proposal: AiPowerPlanProposal) => {
      if (powerPlanBusyRef.current) return;
      powerPlanBusyRef.current = true;
      setPowerPlanBusy(true);
      setPowerPlanError(null);
      const start = performance.now();
      try {
        const res = await applyAiPowerPlan(proposal);
        const durationMs = performance.now() - start;
        appendLog(`Применение схемы: ${proposal.plan_name}`, durationMs, res);
        if (res.success && mountedRef.current) {
          setPowerPlanProposal(null);
          const updatedState = await getAiPowerPlanState();
          if (mountedRef.current) {
            setPowerPlanState(updatedState);
          }
          showToast(true, `Активирована схема ${proposal.plan_name}`);
        } else if (mountedRef.current) {
          setPowerPlanError(res.stderr || "Не удалось применить схему питания");
          showToast(false, "Ошибка применения схемы питания");
        }
      } catch (error) {
        const durationMs = performance.now() - start;
        const msg = toErrorMessage(error);
        if (mountedRef.current) {
          setPowerPlanError(msg);
          appendLog(`Применение схемы: ${proposal.plan_name}`, durationMs, {
            success: false,
            stdout: "",
            stderr: msg,
            executed_cmd: "apply_ai_power_plan",
          });
        }
      } finally {
        powerPlanBusyRef.current = false;
        if (mountedRef.current) {
          setPowerPlanBusy(false);
        }
      }
    },
    [appendLog, showToast]
  );

  const handleRevertPowerPlan = useCallback(async () => {
    if (powerPlanBusyRef.current) return;
    powerPlanBusyRef.current = true;
    setPowerPlanBusy(true);
    setPowerPlanError(null);
    const start = performance.now();
    try {
      const res = await revertAiPowerPlan();
      const durationMs = performance.now() - start;
      appendLog("Откат схемы AI Power Plan", durationMs, res);
      if (res.success && mountedRef.current) {
        setPowerPlanState(null);
        showToast(true, "Прежняя схема питания восстановлена");
      } else if (mountedRef.current) {
        setPowerPlanError(res.stderr || "Не удалось откатить схему питания");
        showToast(false, "Ошибка отката схемы питания");
      }
    } catch (error) {
      const durationMs = performance.now() - start;
      const msg = toErrorMessage(error);
      if (mountedRef.current) {
        setPowerPlanError(msg);
        appendLog("Откат схемы AI Power Plan", durationMs, {
          success: false,
          stdout: "",
          stderr: msg,
          executed_cmd: "revert_ai_power_plan",
        });
      }
    } finally {
      powerPlanBusyRef.current = false;
      if (mountedRef.current) {
        setPowerPlanBusy(false);
      }
    }
  }, [appendLog, showToast]);

  const handleRefreshNvidia = useCallback(async () => {
    if (nvidiaBusyRef.current || nvidiaLoading) return;
    nvidiaBusyRef.current = true;
    setNvidiaLoading(true);
    setNvidiaAppLoading(true);
    const requestedExe = nvidiaAppExeRef.current;
    const start = performance.now();
    try {
      const [st, appMode] = await Promise.all([
        getNvidiaStatus(),
        getNvidiaAppPowerMode(requestedExe),
      ]);
      const durationMs = performance.now() - start;
      if (mountedRef.current) {
        setNvidiaStatus(st);
        if (nvidiaAppExeRef.current === requestedExe) {
          setNvidiaAppPower(appMode);
        }
        appendLog(
          "Чтение профиля NVIDIA DRS",
          durationMs,
          {
            success: true,
            stdout: st.available
              ? `${st.status_message}${st.driver_version ? ` (Driver ${st.driver_version})` : ""}`
              : st.status_message,
            stderr: "",
            executed_cmd: "NvAPI_DRS_LoadSettings",
          },
          "ok"
        );
      }
    } catch (error) {
      const durationMs = performance.now() - start;
      appendLog(
        "Чтение профиля NVIDIA DRS",
        durationMs,
        {
          success: false,
          stdout: "",
          stderr: toErrorMessage(error),
          executed_cmd: "NvAPI_DRS_LoadSettings",
        },
        "warn"
      );
    } finally {
      nvidiaBusyRef.current = false;
      if (mountedRef.current) {
        setNvidiaLoading(false);
        setNvidiaAppLoading(false);
      }
    }
  }, [appendLog, nvidiaLoading]);

  const runNvidiaMutation = useCallback(
    async (
      actionLabel: string,
      busyKey: string,
      executedCmd: string,
      fn: () => Promise<NvidiaActionResult>
    ): Promise<boolean> => {
      if (nvidiaBusyRef.current || nvidiaLoading) return false;
      nvidiaBusyRef.current = true;
      setNvidiaBusy(true);
      setNvidiaBusySettingId(busyKey);
      const start = performance.now();
      try {
        const res = await fn();
        const durationMs = performance.now() - start;
        if (mountedRef.current) {
          setNvidiaStatus(res.status);
        }
        const alreadyHasCode =
          res.nvapi_status !== null &&
          res.message_ru.includes(String(res.nvapi_status));
        const statusSuffix =
          res.nvapi_status !== null && !res.success && !alreadyHasCode
            ? ` (NVAPI ${res.nvapi_status})`
            : "";
        appendLog(
          actionLabel,
          durationMs,
          {
            success: res.success,
            stdout: res.success ? res.message_ru : "",
            stderr: res.success ? "" : `${res.message_ru}${statusSuffix}`,
            executed_cmd: executedCmd,
          },
          res.success && !res.warning ? "ok" : "warn"
        );
        showToast(res.success, res.message_ru);
        return res.success;
      } catch (error) {
        const durationMs = performance.now() - start;
        const msg = toErrorMessage(error);
        appendLog(
          actionLabel,
          durationMs,
          {
            success: false,
            stdout: "",
            stderr: msg,
            executed_cmd: executedCmd,
          },
          "warn"
        );
        showToast(false, msg);
        return false;
      } finally {
        nvidiaBusyRef.current = false;
        if (mountedRef.current) {
          setNvidiaBusy(false);
          setNvidiaBusySettingId(null);
        }
      }
    },
    [appendLog, nvidiaLoading, showToast]
  );

  const handleApplyNvidiaSetting = useCallback(
    (settingId: string, value: string) => {
      void runNvidiaMutation(
        `NVIDIA DRS: ${settingId} = ${value}`,
        settingId,
        `NvAPI_DRS_SetSetting(${settingId}, ${value})`,
        () => applyNvidiaSetting(settingId, value)
      );
    },
    [runNvidiaMutation]
  );

  const handleSelectNvidiaAppExe = useCallback(
    async (exeName: string) => {
      const clean = exeName.trim();
      if (!clean || nvidiaAppBusyRef.current) return;
      nvidiaAppBusyRef.current = true;
      nvidiaAppExeRef.current = clean;
      setNvidiaAppExe(clean);
      setNvidiaAppLoading(true);
      const start = performance.now();
      try {
        const appMode = await getNvidiaAppPowerMode(clean);
        const durationMs = performance.now() - start;
        if (mountedRef.current && nvidiaAppExeRef.current === clean) {
          const resolvedExe = appMode.exe_name || clean;
          nvidiaAppExeRef.current = resolvedExe;
          setNvidiaAppExe(resolvedExe);
          setNvidiaAppPower(appMode);
          appendLog(
            `Профиль игры NVIDIA: ${clean}`,
            durationMs,
            {
              success: appMode.available,
              stdout: appMode.available
                ? `${appMode.mode_label} (${appMode.profile_name ?? "пользовательский"})`
                : "",
              stderr: appMode.available ? "" : appMode.status_message,
              executed_cmd: `NvAPI_DRS_FindApplicationByName(${clean})`,
            },
            appMode.available ? "ok" : "warn"
          );
        }
      } catch (error) {
        const durationMs = performance.now() - start;
        appendLog(
          `Профиль игры NVIDIA: ${clean}`,
          durationMs,
          {
            success: false,
            stdout: "",
            stderr: toErrorMessage(error),
            executed_cmd: `NvAPI_DRS_FindApplicationByName(${clean})`,
          },
          "warn"
        );
      } finally {
        nvidiaAppBusyRef.current = false;
        if (mountedRef.current) {
          setNvidiaAppLoading(false);
        }
      }
    },
    [appendLog]
  );

  const handlePickNvidiaGameExe = useCallback(async (): Promise<
    string | null
  > => {
    try {
      return await pickGameExecutable();
    } catch (error) {
      const msg = toErrorMessage(error);
      appendLog(
        "Выбор файла игры",
        0,
        {
          success: false,
          stdout: "",
          stderr: msg,
          executed_cmd: "GetOpenFileNameW",
        },
        "warn"
      );
      showToast(false, msg);
      return null;
    }
  }, [appendLog, showToast]);

  const handleSetNvidiaAppPowerMode = useCallback(
    async (exeName: string, mode: string) => {
      if (nvidiaAppBusyRef.current || nvidiaBusyRef.current) return;
      nvidiaAppBusyRef.current = true;
      setNvidiaAppBusy(true);
      const start = performance.now();
      try {
        const res = await setNvidiaAppPowerMode(exeName, mode);
        const durationMs = performance.now() - start;
        if (mountedRef.current) {
          if (
            nvidiaAppExeRef.current.toLowerCase() ===
            (res.app_mode.exe_name || exeName).toLowerCase()
          ) {
            setNvidiaAppPower(res.app_mode);
          }
          setNvidiaStatus(res.status);
        }
        const alreadyHasCode =
          res.nvapi_status !== null &&
          res.message_ru.includes(String(res.nvapi_status));
        const suffix =
          res.nvapi_status !== null && !res.success && !alreadyHasCode
            ? ` (NVAPI ${res.nvapi_status})`
            : "";
        appendLog(
          `NVIDIA App (${exeName}): ${mode}`,
          durationMs,
          {
            success: res.success,
            stdout: res.success ? res.message_ru : "",
            stderr: res.success ? "" : `${res.message_ru}${suffix}`,
            executed_cmd: `set_nvidia_app_power_mode(${exeName}, ${mode})`,
          },
          res.success && !res.warning ? "ok" : "warn"
        );
        showToast(res.success, res.message_ru);
      } catch (error) {
        const durationMs = performance.now() - start;
        const msg = toErrorMessage(error);
        appendLog(
          `NVIDIA App (${exeName}): ${mode}`,
          durationMs,
          {
            success: false,
            stdout: "",
            stderr: msg,
            executed_cmd: `set_nvidia_app_power_mode(${exeName}, ${mode})`,
          },
          "warn"
        );
        showToast(false, msg);
      } finally {
        nvidiaAppBusyRef.current = false;
        if (mountedRef.current) {
          setNvidiaAppBusy(false);
        }
      }
    },
    [appendLog, showToast]
  );

  const handleApplyNvidiaPreset = useCallback(() => {
    const requestedExe = nvidiaAppExeRef.current;
    void runNvidiaMutation(
      "NVIDIA DRS: Игровой пресет",
      "__preset__",
      "apply_nvidia_gaming_preset",
      applyNvidiaGamingPreset
    ).then((ok) => {
      if (!ok || !mountedRef.current || nvidiaAppExeRef.current !== requestedExe) {
        return;
      }
      void getNvidiaAppPowerMode(requestedExe)
        .then((appMode) => {
          if (mountedRef.current && nvidiaAppExeRef.current === requestedExe) {
            setNvidiaAppPower(appMode);
          }
        })
        .catch(() => {});
    });
  }, [runNvidiaMutation]);

  const handleRestoreNvidiaBaseline = useCallback(() => {
    const requestedExe = nvidiaAppExeRef.current;
    void runNvidiaMutation(
      "NVIDIA DRS: Откат к исходным",
      "__restore__",
      "restore_nvidia_baseline",
      restoreNvidiaBaseline
    ).then((ok) => {
      if (!ok || !mountedRef.current || nvidiaAppExeRef.current !== requestedExe) {
        return;
      }
      void getNvidiaAppPowerMode(requestedExe)
        .then((appMode) => {
          if (mountedRef.current && nvidiaAppExeRef.current === requestedExe) {
            setNvidiaAppPower(appMode);
          }
        })
        .catch(() => {});
    });
  }, [runNvidiaMutation]);

  const handleRefreshNetwork = useCallback(async () => {
    if (networkLoadingRef.current) return;
    networkLoadingRef.current = true;
    const seq = ++networkRefreshSeqRef.current;
    setNetworkLoading(true);
    const start = performance.now();
    try {
      const data = await getNetworkOverview();
      const durationMs = performance.now() - start;
      if (mountedRef.current) {
        if (seq === networkRefreshSeqRef.current) {
          setNetworkOverview(data);
        }
        const summary = data.adapter
          ? `${data.adapter.name} (${data.adapter.connection_type}, ${data.adapter.link_speed})`
          : data.adapter_error || "Активный адаптер не обнаружен";
        appendLog(
          "Диагностика сети",
          durationMs,
          {
            success: Boolean(data.adapter),
            stdout: data.adapter ? summary : "",
            stderr: data.adapter ? "" : summary,
            executed_cmd: "get_network_overview",
          },
          data.adapter ? "ok" : "warn"
        );
      }
    } catch (error) {
      const durationMs = performance.now() - start;
      const msg = toErrorMessage(error);
      if (mountedRef.current) {
        appendLog("Диагностика сети", durationMs, {
          success: false,
          stdout: "",
          stderr: msg,
          executed_cmd: "get_network_overview",
        });
        showToast(false, "Не удалось выполнить диагностику сети");
      }
    } finally {
      networkLoadingRef.current = false;
      if (mountedRef.current) {
        setNetworkLoading(false);
      }
    }
  }, [appendLog, showToast]);

  useEffect(() => {
    if (activeTab === "network" && !networkOverview && !networkLoadingRef.current) {
      void handleRefreshNetwork();
    }
  }, [activeTab, handleRefreshNetwork, networkOverview]);

  const handleRunPingTest = useCallback(async () => {
    if (networkPingBusyRef.current) return;
    networkPingBusyRef.current = true;
    setNetworkPingBusy(true);
    setNetworkPingError(null);
    const start = performance.now();
    try {
      const report = await runNetworkPingTest();
      const durationMs = performance.now() - start;
      if (mountedRef.current) {
        setNetworkPingReport(report);
        const avgText =
          report.avg_ms !== null ? `${report.avg_ms.toFixed(1)} ms` : "н/д";
        const jitterText =
          report.jitter_ms !== null
            ? `${report.jitter_ms.toFixed(1)} ms`
            : "н/д";
        const summary = `Пинг: ${avgText}, джиттер: ${jitterText}, потери: ${report.loss_percent.toFixed(1)}%`;
        const isLocalTun =
          Boolean(report.local_tun_reply) ||
          (report.avg_ms !== null && report.avg_ms < 1.0);
        const warnNote = isLocalTun
          ? "Локальный ответ (<1 ms) — активен VPN/TUN. Отключите VPN для замера реального пинга провайдера."
          : report.has_warning
            ? "Обнаружены потери пакетов или повышенный джиттер (>15 ms)."
            : "";
        appendLog(
          "Тест пинга и джиттера (1.1.1.1 / 8.8.8.8)",
          durationMs,
          {
            success: true,
            stdout: summary,
            stderr: warnNote,
            executed_cmd: "run_network_ping_test(1.1.1.1, 8.8.8.8, count=10)",
          },
          isLocalTun || report.has_warning ? "warn" : "ok"
        );
      }
    } catch (error) {
      const durationMs = performance.now() - start;
      const msg = toErrorMessage(error);
      if (mountedRef.current) {
        setNetworkPingError(msg);
        appendLog("Тест пинга и джиттера", durationMs, {
          success: false,
          stdout: "",
          stderr: msg,
          executed_cmd: "run_network_ping_test",
        });
      }
    } finally {
      networkPingBusyRef.current = false;
      if (mountedRef.current) {
        setNetworkPingBusy(false);
      }
    }
  }, [appendLog]);

  const runSingleNetworkTweakAction = useCallback(
    async (tweak: NetworkTweakItem, mode: "apply" | "revert") => {
      if (
        networkBusyTweakIdsRef.current.has(tweak.id) ||
        presetRunningRef.current ||
        networkRevertingAllRef.current
      ) {
        return;
      }
      networkBusyTweakIdsRef.current.add(tweak.id);
      setNetworkBusyTweakIds((prev) => {
        const next = new Set(prev);
        next.add(tweak.id);
        return next;
      });

      const isReverting = mode === "revert";
      const actionLabel = isReverting
        ? `Сеть · Откат: ${tweak.title}`
        : `Сеть · Применение: ${tweak.title}`;
      const start = performance.now();

      try {
        if (!isReverting) {
          await ensureAutoBackup("tweak");
        }
        const res = isReverting
          ? await revertNetworkTweak(tweak.id)
          : await applyNetworkTweak(tweak.id);
        const durationMs = performance.now() - start;
        appendLog(actionLabel, durationMs, res);
        if (res.success) {
          showToast(
            true,
            isReverting ? `Откачено: ${tweak.title}` : `Применено: ${tweak.title}`
          );
        } else {
          showToast(false, `Ошибка команды: ${tweak.title}`);
        }
      } catch (error) {
        const durationMs = performance.now() - start;
        appendLog(actionLabel, durationMs, {
          success: false,
          stdout: "",
          stderr: toErrorMessage(error),
          executed_cmd: isReverting ? tweak.revert_cmd : tweak.apply_cmd,
        });
        showToast(false, `Ошибка команды: ${tweak.title}`);
      } finally {
        await refreshNetworkSilent();
        networkBusyTweakIdsRef.current.delete(tweak.id);
        if (mountedRef.current) {
          setNetworkBusyTweakIds((prev) => {
            const next = new Set(prev);
            next.delete(tweak.id);
            return next;
          });
        }
      }
    },
    [appendLog, ensureAutoBackup, refreshNetworkSilent, showToast]
  );

  const handleToggleNetworkTweak = useCallback(
    async (tweak: NetworkTweakItem) => {
      await runSingleNetworkTweakAction(
        tweak,
        tweak.enabled ? "revert" : "apply"
      );
    },
    [runSingleNetworkTweakAction]
  );

  const handleRevertNetworkTweak = useCallback(
    async (tweak: NetworkTweakItem) => {
      await runSingleNetworkTweakAction(tweak, "revert");
    },
    [runSingleNetworkTweakAction]
  );

  const handleRevertAllNetworkTweaks = useCallback(async () => {
    if (
      networkRevertingAllRef.current ||
      presetRunningRef.current ||
      networkBusyTweakIdsRef.current.size > 0
    ) {
      return;
    }

    const targets = (networkOverview?.tweaks ?? []).filter(
      (t) => t.enabled && t.applied_by_app && !t.is_pre_existing
    );
    if (targets.length === 0) return;

    networkRevertingAllRef.current = true;
    setNetworkRevertingAll(true);
    let succeeded = 0;

    try {
      for (const tweak of targets) {
        if (!mountedRef.current) break;
        networkBusyTweakIdsRef.current.add(tweak.id);
        setNetworkBusyTweakIds((prev) => {
          const next = new Set(prev);
          next.add(tweak.id);
          return next;
        });

        const actionLabel = `Сеть · Откат к baseline: ${tweak.title}`;
        const start = performance.now();

        try {
          const res = await revertNetworkTweak(tweak.id);
          const durationMs = performance.now() - start;
          appendLog(actionLabel, durationMs, res);
          if (res.success) {
            succeeded += 1;
          }
        } catch (error) {
          const durationMs = performance.now() - start;
          appendLog(actionLabel, durationMs, {
            success: false,
            stdout: "",
            stderr: toErrorMessage(error),
            executed_cmd: tweak.revert_cmd,
          });
        } finally {
          networkBusyTweakIdsRef.current.delete(tweak.id);
          if (mountedRef.current) {
            setNetworkBusyTweakIds((prev) => {
              const next = new Set(prev);
              next.delete(tweak.id);
              return next;
            });
          }
        }
      }

      await refreshNetworkSilent();
      if (mountedRef.current) {
        showToast(
          succeeded === targets.length,
          `Сетевые твики откачены: ${succeeded} из ${targets.length}`
        );
      }
    } finally {
      networkRevertingAllRef.current = false;
      if (mountedRef.current) {
        setNetworkRevertingAll(false);
      }
    }
  }, [appendLog, networkOverview, refreshNetworkSilent, showToast]);

  const handleFlushNetworkDns = useCallback(async () => {
    if (networkFlushDnsBusyRef.current) return;
    networkFlushDnsBusyRef.current = true;
    setNetworkFlushDnsBusy(true);
    const start = performance.now();
    try {
      const res = await flushNetworkDns();
      const durationMs = performance.now() - start;
      appendLog("Сброс DNS-кэша (ipconfig /flushdns)", durationMs, res);
      const text = res.success
        ? "DNS-кэш очищен"
        : res.stderr || "Ошибка сброса DNS";
      if (mountedRef.current) {
        setNetworkFlushDnsStatus({ success: res.success, text });
      }
      showToast(res.success, res.success ? "DNS-кэш успешно очищен" : text);
    } catch (error) {
      const durationMs = performance.now() - start;
      const msg = toErrorMessage(error);
      appendLog("Сброс DNS-кэша (ipconfig /flushdns)", durationMs, {
        success: false,
        stdout: "",
        stderr: msg,
        executed_cmd: "ipconfig /flushdns",
      });
      if (mountedRef.current) {
        setNetworkFlushDnsStatus({ success: false, text: msg });
      }
      showToast(false, "Не удалось сбросить DNS-кэш");
    } finally {
      networkFlushDnsBusyRef.current = false;
      if (mountedRef.current) {
        setNetworkFlushDnsBusy(false);
      }
    }
  }, [appendLog, showToast]);

  const handleSelectNetworkDnsPreset = useCallback(
    async (preset: DnsPresetId) => {
      if (networkDnsPresetBusyRef.current) return;
      networkDnsPresetBusyRef.current = true;
      setNetworkDnsPresetBusy(true);
      const presetLabel =
        preset === "cloudflare"
          ? "Cloudflare (1.1.1.1)"
          : preset === "google"
            ? "Google (8.8.8.8)"
            : "Авто (DHCP)";
      const start = performance.now();
      try {
        const res = await setNetworkDnsPreset(preset);
        const durationMs = performance.now() - start;
        appendLog(`Смена DNS: ${presetLabel}`, durationMs, res);
        if (mountedRef.current && res.executed_cmd) {
          setNetworkLastDnsCmd(res.executed_cmd);
        }
        showToast(
          res.success,
          res.success
            ? `DNS переключён: ${presetLabel}`
            : `Ошибка смены DNS (${presetLabel})`
        );
      } catch (error) {
        const durationMs = performance.now() - start;
        appendLog(`Смена DNS: ${presetLabel}`, durationMs, {
          success: false,
          stdout: "",
          stderr: toErrorMessage(error),
          executed_cmd: `set_network_dns_preset(${preset})`,
        });
        showToast(false, `Не удалось переключить DNS (${presetLabel})`);
      } finally {
        await refreshNetworkSilent();
        networkDnsPresetBusyRef.current = false;
        if (mountedRef.current) {
          setNetworkDnsPresetBusy(false);
        }
      }
    },
    [appendLog, refreshNetworkSilent, showToast]
  );

  const toggleTweaks = tweaks.filter((t) => t.kind === "toggle");
  const networkDriftCount = (networkOverview?.tweaks ?? []).filter(
    (t) => t.verify_status === "DRIFT"
  ).length;
  const driftCount =
    toggleTweaks.filter((t) => t.verify_status === "DRIFT").length +
    networkDriftCount;
  const activePreset = aiProviders.find(
    (p) => p.id === (aiConfig.provider_id || "gemini")
  );
  const isAiConfigured =
    activePreset && !activePreset.requires_key
      ? true
      : aiConfig.api_key.trim().length > 0;
  const lastLog = logs.length > 0 ? logs[0] : null;

  return (
    <div
      data-theme={theme}
      data-glass={String(glass)}
      className="fo-app-shell h-screen w-screen overflow-hidden bg-surface text-on-surface flex flex-col"
    >
      <Titlebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        isAdmin={stats.is_admin}
        driftCount={driftCount}
        restoreBusy={restoreBusy}
        winterTheme={winterTheme}
        showLogoSnowflake={showLogoSnowflake}
        onCreateRestorePoint={() => void handleCreateRestorePoint()}
        onOpenTutorial={() => void handleOpenExternalUrl(TUTORIAL_URL)}
        onOpenSettings={() => setSettingsModalOpen(true)}
        isPreviewMode={previewMode}
      />

      <div className="flex-1 min-w-0 min-h-0 flex flex-col relative overflow-hidden">
        <main
          className={
            activeTab === "dashboard"
              ? "flex-1 min-h-0 flex flex-col overflow-hidden"
              : "flex-1 min-h-0 overflow-y-auto"
          }
        >
          {activeTab === "dashboard" ? (
            <DashboardView
              stats={stats}
              history={history}
              tweaks={tweaks}
              networkOverview={networkOverview}
              tweaksLoading={tweaksLoading}
              tweaksBusy={busyTweakIds.size > 0}
              skippedSafeIds={skippedSafeIds}
              presetProgress={presetProgress}
              lastLog={lastLog}
              restartBusy={restartBusy}
              onRestartAsAdmin={() => void handleRestartAsAdmin()}
              onApplySafePreset={() => void handleApplySafePreset()}
              onRescanSystem={() => void handleRescanSystem()}
              onNavigateTweaks={(category?: TweakCategory) => {
                setTweaksCategory(category ?? "all");
                setActiveTab("tweaks");
              }}
              onNavigateNetwork={() => setActiveTab("network")}
              onOpenConsoleDrawer={handleOpenDrawer}
            />
          ) : null}

          {activeTab === "system" ? (
            <SystemView
              specs={hardware}
              specsLoading={hardwareLoading}
              specsError={hardwareError}
              onRefreshSpecs={() => void handleRefreshHardware()}
              diagnostics={diagnostics}
              diagnosticsLoading={diagnosticsLoading}
              diagnosticsError={diagnosticsError}
              onRunDiagnostics={() => void handleRunDiagnostics()}
              backupPrefs={backupPrefs}
              backupStatus={backupStatus}
              backupStatusLoading={backupStatusLoading}
              restoreBusy={restoreBusy}
              onUpdateBackupPrefs={handleUpdateBackupPrefs}
              onRefreshBackupStatus={() => void refreshBackupStatus()}
              onCreateRestorePoint={() => void handleCreateRestorePoint()}
              onOpenSystemRestore={() => void handleOpenSystemRestore()}
            />
          ) : null}

          {activeTab === "tweaks" ? (
            <TweaksView
              tweaks={tweaks}
              networkTweaks={networkOverview?.tweaks ?? []}
              loading={tweaksLoading}
              verifying={tweaksVerifying}
              busyIds={busyTweakIds}
              anyNetworkBusy={networkBusyTweakIds.size > 0 || networkRevertingAll}
              skippedSafeIds={skippedSafeIds}
              activeCategory={tweaksCategory}
              onSelectCategory={setTweaksCategory}
              isAdmin={stats.is_admin}
              hardware={hardware}
              actionResults={actionResults}
              presetProgress={presetProgress}
              onToggleTweak={(tweak) => void handleToggleTweak(tweak)}
              onRunActionTweak={(tweak) => void handleRunActionTweak(tweak)}
              onApplySafePreset={() => void handleApplySafePreset()}
              onRevertAll={() => void handleRevertAll()}
              onRefresh={() => void loadTweaks()}
              onVerifyTweaks={() => void handleVerifyTweaks()}
              onRefreshBaseline={() => void handleRefreshBaseline()}
            />
          ) : null}

          {activeTab === "power" ? (
            <PowerView
              specs={hardware}
              topology={cpuTopology}
              aiConfig={aiConfig}
              aiProviders={aiProviders}
              powerPlanState={powerPlanState}
              powerPlanProposal={powerPlanProposal}
              powerPlanBusy={powerPlanBusy}
              powerPlanError={powerPlanError}
              onProposeOfflinePowerPlan={(goal) =>
                void handleProposeOfflinePowerPlan(goal)
              }
              onProposePowerPlan={(goal, comment) =>
                void handleProposePowerPlan(goal, comment)
              }
              onApplyPowerPlan={(proposal) =>
                void handleApplyPowerPlan(proposal)
              }
              onRevertPowerPlan={() => void handleRevertPowerPlan()}
              onDiscardProposal={() => setPowerPlanProposal(null)}
              onOpenApiConfig={() => setApiModalOpen(true)}
            />
          ) : null}

          {activeTab === "nvidia" ? (
            <NvidiaView
              status={nvidiaStatus}
              loading={nvidiaLoading}
              busy={nvidiaBusy}
              busySettingId={nvidiaBusySettingId}
              appExeName={nvidiaAppExe}
              appPowerMode={nvidiaAppPower}
              appPowerLoading={nvidiaAppLoading}
              appPowerBusy={nvidiaAppBusy}
              onSelectAppExe={(exe) => void handleSelectNvidiaAppExe(exe)}
              onPickGameExe={handlePickNvidiaGameExe}
              onSetAppPowerMode={(exe, mode) =>
                void handleSetNvidiaAppPowerMode(exe, mode)
              }
              onRefresh={() => void handleRefreshNvidia()}
              onApplySetting={handleApplyNvidiaSetting}
              onApplyPreset={handleApplyNvidiaPreset}
              onRestoreBaseline={handleRestoreNvidiaBaseline}
            />
          ) : null}

          {activeTab === "network" ? (
            <NetworkView
              overview={networkOverview}
              loading={networkLoading}
              pingReport={networkPingReport}
              pingBusy={networkPingBusy}
              pingError={networkPingError}
              busyTweakIds={networkBusyTweakIds}
              revertingAllNetwork={networkRevertingAll}
              flushDnsBusy={networkFlushDnsBusy}
              flushDnsStatus={networkFlushDnsStatus}
              dnsPresetBusy={networkDnsPresetBusy}
              lastDnsCmd={networkLastDnsCmd}
              isAdmin={stats.is_admin}
              onRefreshNetwork={() => void handleRefreshNetwork()}
              onRunPingTest={() => void handleRunPingTest()}
              onToggleNetworkTweak={(tweak) =>
                void handleToggleNetworkTweak(tweak)
              }
              onRevertNetworkTweak={(tweak) =>
                void handleRevertNetworkTweak(tweak)
              }
              onRevertAllNetworkTweaks={() =>
                void handleRevertAllNetworkTweaks()
              }
              onFlushDns={() => void handleFlushNetworkDns()}
              onSelectDnsPreset={(preset) =>
                void handleSelectNetworkDnsPreset(preset)
              }
            />
          ) : null}

          {activeTab === "cleaner" ? (
            <CleanerView
              mode={cleanerMode}
              onChangeMode={setCleanerMode}
              providers={aiProviders}
              aiConfig={aiConfig}
              onOpenApiConfig={() => setApiModalOpen(true)}
              drawerOpen={drawerOpen}
              analyzing={cleanerAnalyzing}
              killing={cleanerKilling}
              analysis={cleanerAnalysis}
              analysisError={cleanerError}
              selectedNames={selectedProcessNames}
              onToggleSelect={handleToggleProcessSelect}
              onToggleSelectAll={handleToggleProcessSelectAll}
              onAnalyze={() => void handleAnalyzeProcesses()}
              onKillSelected={handleKillSelectedProcesses}
            />
          ) : null}
        </main>

        {toast ? (
          <div
            role="status"
            aria-live="polite"
            className={[
              "absolute right-4 z-20 max-w-[400px] rounded-full bg-surface-highest px-4 py-2 flex items-center gap-2.5 transition-opacity duration-150",
              drawerOpen ? "bottom-[232px]" : "bottom-12",
            ].join(" ")}
          >
            <button
              type="button"
              onClick={() => {
                dismissToast();
                handleOpenDrawer();
              }}
              className="flex items-center gap-2 text-left min-w-0 flex-1"
            >
              <span
                aria-hidden="true"
                className={[
                  "w-2 h-2 rounded-full shrink-0",
                  toast.success ? "bg-ok" : "bg-error",
                ].join(" ")}
              />
              <span className="text-[12px] text-on-surface truncate">
                {toast.message}
              </span>
            </button>
            <button
              type="button"
              onClick={dismissToast}
              aria-label="Закрыть уведомление"
              className="text-on-surface-variant hover:text-on-surface shrink-0"
            >
              <X size={14} strokeWidth={1.75} />
            </button>
          </div>
        ) : null}

        {drawerOpen ? (
          <ConsoleView
            logs={logs}
            onClear={handleClearLogs}
            onCloseDrawer={() => setDrawerOpen(false)}
          />
        ) : (
          <button
            type="button"
            onClick={handleToggleDrawer}
            aria-expanded={drawerOpen}
            className="fo-surface-bar h-9 shrink-0 bg-surface-low hover:bg-surface-container px-5 flex items-center justify-between gap-3 text-left transition-colors duration-150"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              {unreadError ? (
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-full bg-error shrink-0"
                />
              ) : null}
              <span className="text-[12px] font-semibold text-on-surface shrink-0">
                Live Log
              </span>
              {lastLog ? (
                <>
                  <span
                    className={[
                      "px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0",
                      (lastLog.level ??
                        (lastLog.result.success ? "ok" : "err")) === "ok"
                        ? "bg-ok-container text-ok"
                        : (lastLog.level ??
                              (lastLog.result.success ? "ok" : "err")) ===
                            "warn"
                          ? "bg-warn-container text-warn"
                          : "bg-error-container text-on-error-container",
                    ].join(" ")}
                  >
                    {(lastLog.level ??
                      (lastLog.result.success ? "ok" : "err")) === "ok"
                      ? "OK"
                      : (lastLog.level ??
                            (lastLog.result.success ? "ok" : "err")) === "warn"
                        ? "WARN"
                        : "ERR"}
                  </span>
                  <span className="text-[12px] text-on-surface-variant truncate">
                    {lastLog.action}
                  </span>
                </>
              ) : (
                <span className="text-[12px] text-on-surface-variant">
                  Ожидание команд
                </span>
              )}
            </span>

            <span className="flex items-center gap-2 shrink-0">
              <span className="px-2 py-0.5 rounded-full bg-surface-high tabular-nums text-[11px] text-on-surface-variant">
                {logs.length}
              </span>
              <ChevronUp
                size={14}
                strokeWidth={1.75}
                className="text-on-surface-variant"
              />
            </span>
          </button>
        )}
      </div>

      <ApiConfigModal
        open={apiModalOpen}
        onClose={() => setApiModalOpen(false)}
        providers={aiProviders}
        aiConfig={aiConfig}
        onSaveAiConfig={handleSaveAiConfig}
        onTestConnection={handleTestAiConnection}
        onFetchModels={handleFetchProviderModels}
        onOpenExternalUrl={(url) => void handleOpenExternalUrl(url)}
      />

      <SettingsModal
        open={settingsModalOpen}
        onClose={() => setSettingsModalOpen(false)}
        appVersion={appVersion}
        theme={theme}
        glass={glass}
        winterTheme={winterTheme}
        showLogoSnowflake={showLogoSnowflake}
        isAiConfigured={isAiConfigured}
        aiProviderLabel={activePreset?.short_name ?? aiConfig.provider_id}
        onChangeTheme={handleChangeTheme}
        onToggleGlass={handleToggleGlass}
        onToggleWinterTheme={handleToggleWinterTheme}
        onToggleLogoSnowflake={handleToggleLogoSnowflake}
        onOpenApiConfig={() => setApiModalOpen(true)}
        onOpenDataDir={handleOpenDataDir}
        onOpenExternalUrl={handleOpenExternalUrl}
      />

      <SnowfallOverlay enabled={winterTheme} theme={theme} />
    </div>
  );
}
