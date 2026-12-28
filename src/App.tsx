import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { CleanerView } from "./components/CleanerView";
import { ConsoleView } from "./components/ConsoleView";
import { DashboardView } from "./components/DashboardView";
import { Sidebar } from "./components/Sidebar";
import { SystemView } from "./components/SystemView";
import type { TelemetrySample } from "./components/TelemetryChart";
import { Titlebar } from "./components/Titlebar";
import { TweaksView } from "./components/TweaksView";
import {
  analyzeProcesses,
  applyAiPowerPlan,
  applyTweak,
  createRestorePoint,
  fetchProviderModels,
  getAiConfig,
  getAiPowerPlanState,
  getAiProviders,
  getHardwareSpecs,
  getSystemStats,
  getTweaks,
  getUiPrefs,
  isTauriRuntime,
  killSelectedProcesses,
  openExternalUrl,
  proposeAiPowerPlan,
  refreshBaseline,
  rescanSystem,
  restartAsAdmin,
  revertAiPowerPlan,
  revertTweak,
  saveAiConfig,
  saveUiPrefs,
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
  CleanerMode,
  CommandResult,
  ConsoleLogEntry,
  ConsoleLogLevel,
  HardwareSpecs,
  KillProcessesResult,
  NavTab,
  PowerPlanGoal,
  PowerPlanState,
  PresetProgress,
  SystemStats,
  TweakWithStatus,
  UiTheme,
} from "./types/contract";

const MAX_HISTORY = 60;
const MAX_LOGS = 200;
const POLL_INTERVAL_MS = 1500;
const TOAST_DURATION_MS = 4500;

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
  const [cleanerAnalyzing, setCleanerAnalyzing] = useState(false);
  const [cleanerKilling, setCleanerKilling] = useState(false);
  const [cleanerAnalysis, setCleanerAnalysis] =
    useState<AnalyzeProcessesResult | null>(null);
  const [cleanerError, setCleanerError] = useState<string | null>(null);
  const [selectedProcessNames, setSelectedProcessNames] = useState<Set<string>>(
    () => new Set()
  );
  const [theme, setTheme] = useState<UiTheme>("matte");
  const [hardware, setHardware] = useState<HardwareSpecs | null>(null);
  const [hardwareLoading, setHardwareLoading] = useState(false);
  const [hardwareError, setHardwareError] = useState<string | null>(null);
  const [tweaksVerifying, setTweaksVerifying] = useState(false);
  const [powerPlanState, setPowerPlanState] = useState<PowerPlanState | null>(
    null
  );
  const [powerPlanProposal, setPowerPlanProposal] =
    useState<AiPowerPlanProposal | null>(null);
  const [powerPlanBusy, setPowerPlanBusy] = useState(false);
  const [powerPlanError, setPowerPlanError] = useState<string | null>(null);
  const [logs, setLogs] = useState<ConsoleLogEntry[]>([]);
  const [unreadError, setUnreadError] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const previewMode = !isTauriRuntime();
  const activeTabRef = useRef<NavTab>(activeTab);
  const pollInFlightRef = useRef(false);
  const presetRunningRef = useRef(false);
  const mountedRef = useRef(true);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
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
        level ?? (result.success ? "ok" : "err");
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
      if (resolvedLevel === "err" && activeTabRef.current !== "console") {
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

  useEffect(() => {
    let cancelled = false;

    const pollStats = async () => {
      if (pollInFlightRef.current || cancelled) return;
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

    void pollStats();
    const intervalId = window.setInterval(() => {
      void pollStats();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, []);

  useEffect(() => {
    void loadTweaks();
  }, [loadTweaks]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    void getUiPrefs()
      .then((prefs) => {
        if (mountedRef.current) {
          setTheme(prefs.theme);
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
  }, []);

  const handleSelectTab = useCallback((tab: NavTab) => {
    setActiveTab(tab);
    if (tab === "console") {
      setUnreadError(false);
      setDrawerOpen(false);
    }
  }, []);

  const handleToggleTweak = useCallback(
    async (tweak: TweakWithStatus) => {
      if (
        tweak.kind !== "toggle" ||
        busyTweakIds.has(tweak.id) ||
        presetRunningRef.current
      ) {
        return;
      }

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
        if (mountedRef.current) {
          setBusyTweakIds((prev) => {
            const next = new Set(prev);
            next.delete(tweak.id);
            return next;
          });
        }
      }
    },
    [appendLog, busyTweakIds, loadTweaks, showToast]
  );

  const handleRunActionTweak = useCallback(
    async (tweak: TweakWithStatus) => {
      if (
        tweak.kind !== "action" ||
        busyTweakIds.has(tweak.id) ||
        presetRunningRef.current
      ) {
        return;
      }

      setBusyTweakIds((prev) => {
        const next = new Set(prev);
        next.add(tweak.id);
        return next;
      });

      const actionLabel = `Действие: ${tweak.title}`;
      const start = performance.now();

      try {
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
        if (mountedRef.current) {
          setBusyTweakIds((prev) => {
            const next = new Set(prev);
            next.delete(tweak.id);
            return next;
          });
        }
      }
    },
    [appendLog, busyTweakIds, showToast]
  );

  const handleApplySafePreset = useCallback(async () => {
    if (presetRunningRef.current || busyTweakIds.size > 0) return;

    const targets = tweaks.filter(
      (t) => t.kind === "toggle" && t.risk === "safe" && !t.enabled
    );
    if (targets.length === 0) return;

    presetRunningRef.current = true;
    let succeeded = 0;

    try {
      for (let i = 0; i < targets.length; i += 1) {
        if (!mountedRef.current) break;
        const tweak = targets[i];
        setPresetProgress({ mode: "safe", current: i + 1, total: targets.length });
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
  }, [appendLog, busyTweakIds.size, loadTweaks, showToast, tweaks]);

  const handleRevertAll = useCallback(async () => {
    if (presetRunningRef.current || busyTweakIds.size > 0) return;

    const targets = tweaks.filter(
      (t) => t.kind === "toggle" && t.enabled && t.applied_by_app
    );
    if (targets.length === 0) return;

    presetRunningRef.current = true;
    let succeeded = 0;

    try {
      for (let i = 0; i < targets.length; i += 1) {
        if (!mountedRef.current) break;
        const tweak = targets[i];
        setPresetProgress({ mode: "revert", current: i + 1, total: targets.length });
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
          `Откат завершён: ${succeeded} из ${targets.length}`
        );
      }
    } finally {
      presetRunningRef.current = false;
      if (mountedRef.current) {
        setPresetProgress(null);
      }
    }
  }, [appendLog, busyTweakIds.size, loadTweaks, showToast, tweaks]);

  const handleRescanSystem = useCallback(async () => {
    if (tweaksLoading) return;
    setTweaksLoading(true);
    const start = performance.now();
    try {
      const data = await rescanSystem();
      const durationMs = performance.now() - start;
      if (mountedRef.current) {
        setTweaks(data);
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
      if (mountedRef.current) {
        setTweaksLoading(false);
      }
    }
  }, [appendLog, showToast, tweaksLoading]);

  const handleRefreshBaseline = useCallback(async () => {
    if (tweaksLoading || presetRunningRef.current) return;
    setTweaksLoading(true);
    const start = performance.now();
    try {
      const data = await refreshBaseline();
      const durationMs = performance.now() - start;
      if (mountedRef.current) {
        setTweaks(data);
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
      if (mountedRef.current) {
        setTweaksLoading(false);
      }
    }
  }, [appendLog, showToast, tweaksLoading]);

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
    (url: string) => {
      void openExternalUrl(url).catch((error) => {
        showToast(false, toErrorMessage(error));
      });
    },
    [showToast]
  );

  const handleAnalyzeProcesses = useCallback(
    async (draftConfig?: AiConfig) => {
      if (cleanerAnalyzing || cleanerKilling) return;
      setCleanerAnalyzing(true);
      setCleanerError(null);
      const start = performance.now();

      try {
        if (cleanerMode === "ai" && draftConfig) {
          await saveAiConfig(draftConfig);
          if (mountedRef.current) {
            setAiConfig(draftConfig);
          }
        }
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
        if (mountedRef.current) {
          setCleanerAnalyzing(false);
        }
      }
    },
    [appendLog, cleanerAnalyzing, cleanerKilling, cleanerMode]
  );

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
      if (cleanerKilling || cleanerAnalyzing || selectedProcessNames.size === 0) {
        return null;
      }
      setCleanerKilling(true);
      const targets = Array.from(selectedProcessNames);
      const start = performance.now();

      try {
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
            executed_cmd: `kill_selected_processes(${targets.join(", ")})`,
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
          executed_cmd: `kill_selected_processes(${targets.join(", ")})`,
        });
        showToast(false, "Ошибка завершения процессов");
        return null;
      } finally {
        if (mountedRef.current) {
          setCleanerKilling(false);
        }
      }
    }, [
      appendLog,
      cleanerAnalyzing,
      cleanerKilling,
      selectedProcessNames,
      showToast,
    ]);

  const handleRestartAsAdmin = useCallback(async () => {
    if (restartBusy || stats.is_admin) return;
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
      if (mountedRef.current) {
        setRestartBusy(false);
      }
    }
  }, [appendLog, restartBusy, showToast, stats.is_admin]);

  const handleCreateRestorePoint = useCallback(async () => {
    if (restoreBusy) return;
    setRestoreBusy(true);

    const label = formatRestoreLabel(new Date());
    const actionLabel = `Точка восстановления: ${label}`;
    const start = performance.now();

    try {
      const result = await createRestorePoint(label);
      const durationMs = performance.now() - start;
      appendLog(actionLabel, durationMs, result);
      if (result.success) {
        showToast(true, "Точка восстановления создана");
      } else {
        showToast(false, "Не удалось создать точку восстановления");
      }
    } catch (error) {
      const durationMs = performance.now() - start;
      appendLog(actionLabel, durationMs, {
        success: false,
        stdout: "",
        stderr: toErrorMessage(error),
        executed_cmd: `Checkpoint-Computer -Description '${label}'`,
      });
      showToast(false, "Не удалось создать точку восстановления");
    } finally {
      if (mountedRef.current) {
        setRestoreBusy(false);
      }
    }
  }, [appendLog, restoreBusy, showToast]);

  const handleClearLogs = useCallback(() => {
    setLogs([]);
    setUnreadError(false);
  }, []);

  const handleChangeTheme = useCallback(
    (nextTheme: UiTheme) => {
      setTheme(nextTheme);
      void saveUiPrefs({ theme: nextTheme }).catch((error) => {
        showToast(false, toErrorMessage(error));
      });
    },
    [showToast]
  );

  const handleRefreshHardware = useCallback(async () => {
    if (hardwareLoading) return;
    setHardwareLoading(true);
    setHardwareError(null);
    const start = performance.now();
    try {
      const specs = await getHardwareSpecs(true);
      const durationMs = performance.now() - start;
      if (mountedRef.current) {
        setHardware(specs);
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
      if (mountedRef.current) {
        setHardwareLoading(false);
      }
    }
  }, [appendLog, hardwareLoading]);

  const handleVerifyTweaks = useCallback(async () => {
    if (tweaksVerifying || tweaksLoading || presetRunningRef.current) return;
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
        const driftCount = toggles.filter(
          (t) => t.verify_status === "DRIFT"
        ).length;
        const preCount = toggles.filter(
          (t) => t.verify_status === "PRE_EXISTING"
        ).length;
        const summary = `VERIFIED: ${verifiedCount}, DRIFT: ${driftCount}, PRE-EXISTING: ${preCount}`;
        appendLog(
          "Аудит твиков (Verify)",
          durationMs,
          {
            success: driftCount === 0,
            stdout: summary,
            stderr:
              driftCount > 0
                ? `Обнаружен дрейф настроек в системе: ${driftCount}`
                : "",
            executed_cmd: "verify_tweaks",
          },
          driftCount > 0 ? "warn" : "ok"
        );
        showToast(
          driftCount === 0,
          driftCount > 0
            ? `Verify: обнаружен дрейф (${driftCount})`
            : `Verify: проверено (${verifiedCount} активно)`
        );
      }
    } catch (error) {
      const durationMs = performance.now() - start;
      const msg = toErrorMessage(error);
      if (mountedRef.current) {
        appendLog("Аудит твиков (Verify)", durationMs, {
          success: false,
          stdout: "",
          stderr: msg,
          executed_cmd: "verify_tweaks",
        });
        showToast(false, "Не удалось выполнить Verify");
      }
    } finally {
      if (mountedRef.current) {
        setTweaksVerifying(false);
      }
    }
  }, [appendLog, showToast, tweaksLoading, tweaksVerifying]);

  const handleProposePowerPlan = useCallback(
    async (goal: PowerPlanGoal, comment: string) => {
      if (powerPlanBusy) return;
      setPowerPlanBusy(true);
      setPowerPlanError(null);
      const start = performance.now();
      try {
        const proposal = await proposeAiPowerPlan(goal, comment);
        const durationMs = performance.now() - start;
        if (mountedRef.current) {
          setPowerPlanProposal(proposal);
          appendLog(`AI Power Plan (${goal})`, durationMs, {
            success: true,
            stdout: `${proposal.plan_name} · параметров: ${proposal.changes.length}`,
            stderr: "",
            executed_cmd: `propose_ai_power_plan(${goal})`,
          });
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
        if (mountedRef.current) {
          setPowerPlanBusy(false);
        }
      }
    },
    [appendLog, powerPlanBusy]
  );

  const handleApplyPowerPlan = useCallback(
    async (proposal: AiPowerPlanProposal) => {
      if (powerPlanBusy) return;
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
        if (mountedRef.current) {
          setPowerPlanBusy(false);
        }
      }
    },
    [appendLog, powerPlanBusy, showToast]
  );

  const handleRevertPowerPlan = useCallback(async () => {
    if (powerPlanBusy) return;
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
      if (mountedRef.current) {
        setPowerPlanBusy(false);
      }
    }
  }, [appendLog, powerPlanBusy, showToast]);

  const toggleTweaks = tweaks.filter((t) => t.kind === "toggle");
  const appliedCount = toggleTweaks.filter((t) => t.enabled).length;
  const lastLog = logs.length > 0 ? logs[0] : null;
  const showDrawerBar = activeTab !== "console";

  return (
    <div className="fo-app-shell h-screen w-screen overflow-hidden bg-[#09090B] text-[#EDEDED] flex flex-col">
      <Titlebar
        isAdmin={stats.is_admin}
        restoreBusy={restoreBusy}
        theme={theme}
        onChangeTheme={handleChangeTheme}
        onCreateRestorePoint={() => void handleCreateRestorePoint()}
        onOpenDrawer={() => setDrawerOpen(true)}
        isPreviewMode={previewMode}
      />

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          appliedCount={appliedCount}
          totalTweaks={toggleTweaks.length}
          logCount={logs.length}
          hasRecentError={unreadError}
          stats={stats}
        />

        <div className="flex-1 min-w-0 min-h-0 flex flex-col relative overflow-hidden">
          <main
            className={
              activeTab === "console"
                ? "flex-1 min-h-0 overflow-hidden"
                : "flex-1 min-h-0 overflow-y-auto"
            }
          >
            {activeTab === "dashboard" ? (
              <DashboardView
                stats={stats}
                history={history}
                tweaks={tweaks}
                tweaksLoading={tweaksLoading}
                lastLog={lastLog}
                restartBusy={restartBusy}
                onRestartAsAdmin={() => void handleRestartAsAdmin()}
                onRescanSystem={() => void handleRescanSystem()}
                onNavigateTweaks={() => handleSelectTab("tweaks")}
                onNavigateConsole={() => handleSelectTab("console")}
              />
            ) : null}

            {activeTab === "system" ? (
              <SystemView
                specs={hardware}
                specsLoading={hardwareLoading}
                specsError={hardwareError}
                onRefreshSpecs={() => void handleRefreshHardware()}
                powerPlanState={powerPlanState}
                powerPlanProposal={powerPlanProposal}
                powerPlanBusy={powerPlanBusy}
                powerPlanError={powerPlanError}
                onProposePowerPlan={(goal, comment) =>
                  void handleProposePowerPlan(goal, comment)
                }
                onApplyPowerPlan={(proposal) =>
                  void handleApplyPowerPlan(proposal)
                }
                onRevertPowerPlan={() => void handleRevertPowerPlan()}
                onDiscardProposal={() => setPowerPlanProposal(null)}
              />
            ) : null}

            {activeTab === "tweaks" ? (
              <TweaksView
                tweaks={tweaks}
                loading={tweaksLoading}
                verifying={tweaksVerifying}
                busyIds={busyTweakIds}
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

            {activeTab === "cleaner" ? (
              <CleanerView
                mode={cleanerMode}
                onChangeMode={setCleanerMode}
                providers={aiProviders}
                aiConfig={aiConfig}
                onSaveAiConfig={handleSaveAiConfig}
                onTestConnection={handleTestAiConnection}
                onFetchModels={handleFetchProviderModels}
                onOpenExternalUrl={handleOpenExternalUrl}
                drawerOpen={drawerOpen}
                analyzing={cleanerAnalyzing}
                killing={cleanerKilling}
                analysis={cleanerAnalysis}
                analysisError={cleanerError}
                selectedNames={selectedProcessNames}
                onToggleSelect={handleToggleProcessSelect}
                onToggleSelectAll={handleToggleProcessSelectAll}
                onAnalyze={(draftConfig) =>
                  void handleAnalyzeProcesses(draftConfig)
                }
                onKillSelected={handleKillSelectedProcesses}
              />
            ) : null}

            {activeTab === "console" ? (
              <ConsoleView
                logs={logs}
                mode="full"
                onClear={handleClearLogs}
              />
            ) : null}
          </main>

          {toast ? (
            <div
              role="status"
              aria-live="polite"
              className={[
                "absolute right-4 z-20 max-w-[380px] rounded-[6px] border border-[#303036] bg-[#18181B] px-3 py-2 flex items-center gap-2 transition-opacity duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
                showDrawerBar && drawerOpen
                  ? "bottom-[264px]"
                  : showDrawerBar
                    ? "bottom-11"
                    : "bottom-4",
              ].join(" ")}
            >
              <button
                type="button"
                onClick={() => {
                  dismissToast();
                  handleSelectTab("console");
                }}
                className="flex items-center gap-2 text-left min-w-0 flex-1"
              >
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{
                    backgroundColor: toast.success ? "#4CC38A" : "#E5484D",
                  }}
                />
                <span className="text-[12px] text-[#EDEDED] truncate">
                  {toast.message}
                </span>
              </button>
              <button
                type="button"
                onClick={dismissToast}
                aria-label="Закрыть уведомление"
                className="text-[#71717A] hover:text-[#EDEDED] shrink-0 transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>
          ) : null}

          {showDrawerBar ? (
            <>
              {drawerOpen ? (
                <ConsoleView
                  logs={logs}
                  mode="drawer"
                  onClear={handleClearLogs}
                  onCloseDrawer={() => setDrawerOpen(false)}
                />
              ) : null}

              <button
                type="button"
                onClick={() => setDrawerOpen((prev) => !prev)}
                aria-expanded={drawerOpen}
                className="h-8 shrink-0 border-t border-[#222226] bg-[#09090B] hover:bg-[#111113] px-4 flex items-center justify-between gap-3 text-left transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className="text-[12px] font-medium text-[#EDEDED] shrink-0">
                    Live Log
                  </span>
                  {lastLog ? (
                    <>
                      <span
                        className="font-mono text-[11px] tracking-[0.02em] shrink-0"
                        style={{
                          color:
                            (lastLog.level ??
                              (lastLog.result.success ? "ok" : "err")) === "ok"
                              ? "#4CC38A"
                              : (lastLog.level ??
                                    (lastLog.result.success ? "ok" : "err")) ===
                                  "warn"
                                ? "#F59E0B"
                                : "#E5484D",
                        }}
                      >
                        {(lastLog.level ??
                          (lastLog.result.success ? "ok" : "err")) === "ok"
                          ? "OK"
                          : (lastLog.level ??
                                (lastLog.result.success ? "ok" : "err")) ===
                              "warn"
                            ? "WARN"
                            : "ERR"}
                      </span>
                      <span className="text-[12px] text-[#71717A] truncate">
                        {lastLog.action}
                      </span>
                    </>
                  ) : (
                    <span className="text-[12px] text-[#71717A]">
                      Ожидание команд
                    </span>
                  )}
                </span>

                <span className="flex items-center gap-2 shrink-0">
                  <span className="font-mono tabular-nums text-[11px] text-[#71717A]">
                    {logs.length}
                  </span>
                  {drawerOpen ? (
                    <ChevronDown
                      size={14}
                      strokeWidth={1.5}
                      className="text-[#71717A]"
                    />
                  ) : (
                    <ChevronUp
                      size={14}
                      strokeWidth={1.5}
                      className="text-[#71717A]"
                    />
                  )}
                </span>
              </button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
