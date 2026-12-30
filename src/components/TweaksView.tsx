import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import type {
  ActionTweakResult,
  HardwareSpecs,
  NetworkTweakItem,
  PresetProgress,
  TweakCategory,
  TweakWithStatus,
} from "../types/contract";

export type TweakCategoryFilter = "all" | TweakCategory;

export interface TweaksViewProps {
  tweaks: TweakWithStatus[];
  networkTweaks: NetworkTweakItem[];
  loading: boolean;
  verifying: boolean;
  busyIds: Set<string>;
  anyNetworkBusy: boolean;
  skippedSafeIds: Set<string>;
  activeCategory: TweakCategoryFilter;
  onSelectCategory: (category: TweakCategoryFilter) => void;
  isAdmin: boolean;
  hardware: HardwareSpecs | null;
  actionResults: Record<string, ActionTweakResult>;
  presetProgress: PresetProgress | null;
  onToggleTweak: (tweak: TweakWithStatus) => void;
  onRunActionTweak: (tweak: TweakWithStatus) => void;
  onApplySafePreset: () => void;
  onRevertAll: () => void;
  onRefresh: () => void;
  onVerifyTweaks: () => void;
  onRefreshBaseline: () => void;
}

const FILTER_TABS: { id: TweakCategoryFilter; label: string }[] = [
  { id: "all", label: "Все" },
  { id: "Power", label: "Power" },
  { id: "System", label: "System" },
  { id: "Gaming", label: "Gaming" },
  { id: "Cleanup", label: "Cleanup" },
];

type CodeField = "apply_cmd" | "revert_cmd" | "check_cmd";

const TOGGLE_CODE_BLOCKS: {
  key: CodeField;
  label: string;
  fieldName: string;
}[] = [
  { key: "apply_cmd", label: "Применение", fieldName: "apply_cmd" },
  { key: "revert_cmd", label: "Откат", fieldName: "revert_cmd" },
  { key: "check_cmd", label: "Проверка", fieldName: "check_cmd" },
];

const ACTION_CODE_BLOCKS: {
  key: CodeField;
  label: string;
  fieldName: string;
}[] = [
  { key: "apply_cmd", label: "Выполнение", fieldName: "apply_cmd" },
  { key: "check_cmd", label: "Проверка", fieldName: "check_cmd" },
];

function getHardwareGuardWarning(
  tweakId: string,
  hw: HardwareSpecs | null
): string | null {
  if (!hw) return null;
  const isLaptop = hw.device_type === "Laptop";
  const hasHdd = hw.disks.some(
    (d) => d.media_type.toUpperCase() === "HDD"
  );
  const lowRam = hw.ram.total_gb > 0 && hw.ram.total_gb <= 8.5;
  const hasDiscreteGpu = hw.gpus.some((g) => g.vram_gb >= 4);

  if (
    isLaptop &&
    (tweakId === "power_high_performance" || tweakId === "power_usb_suspend_off")
  ) {
    return hw.on_battery
      ? "Ноутбук работает от батареи: этот твик повысит расход заряда."
      : "Устройство Laptop: при переходе на батарею автономность может снизиться.";
  }
  if (isLaptop && tweakId === "power_hibernation_off") {
    return "На ноутбуке отключение гибернации отключает аварийный сон при критическом разряде.";
  }
  if (hasHdd && tweakId === "system_disable_sysmain") {
    return "Обнаружен HDD: отключение SysMain может замедлить запуск программ с жёсткого диска.";
  }
  if (lowRam && tweakId === "system_svchost_merge") {
    return "ОЗУ <= 8 GB: объединение svchost снижает стабильность изоляции служб при нехватке памяти.";
  }
  if (!hasDiscreteGpu && tweakId === "gaming_enable_hags") {
    return "Не обнаружена дискретная GPU (>= 4 GB VRAM): HAGS может не поддерживаться драйвером.";
  }
  return null;
}

export function TweaksView({
  tweaks,
  networkTweaks,
  loading,
  verifying,
  busyIds,
  anyNetworkBusy,
  skippedSafeIds,
  activeCategory,
  onSelectCategory,
  isAdmin,
  hardware,
  actionResults,
  presetProgress,
  onToggleTweak,
  onRunActionTweak,
  onApplySafePreset,
  onRevertAll,
  onRefresh,
  onVerifyTweaks,
  onRefreshBaseline,
}: TweaksViewProps) {
  const [query, setQuery] = useState("");
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmRevertAll, setConfirmRevertAll] = useState(false);

  const copyTimerRef = useRef<number | null>(null);
  const confirmTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
    };
  }, []);

  const toggleTweaks = useMemo(
    () => tweaks.filter((t) => t.kind === "toggle"),
    [tweaks]
  );

  const appliedCount = useMemo(
    () => toggleTweaks.filter((t) => t.enabled).length,
    [toggleTweaks]
  );

  const revertableCount = useMemo(() => {
    const mainCount = toggleTweaks.filter(
      (t) => t.enabled && t.applied_by_app && !t.is_pre_existing
    ).length;
    const netCount = networkTweaks.filter(
      (t) => t.enabled && t.applied_by_app && !t.is_pre_existing
    ).length;
    return mainCount + netCount;
  }, [networkTweaks, toggleTweaks]);

  const actionCount = useMemo(
    () => tweaks.filter((t) => t.kind === "action").length,
    [tweaks]
  );

  const hasUncheckedToggles = useMemo(
    () => toggleTweaks.length > 0 && toggleTweaks.some((t) => !t.status_checked),
    [toggleTweaks]
  );

  const pendingSafeCount = useMemo(
    () =>
      toggleTweaks.filter(
        (t) => t.risk === "safe" && !t.enabled && !skippedSafeIds.has(t.id)
      ).length,
    [skippedSafeIds, toggleTweaks]
  );

  const driftCount = useMemo(
    () =>
      toggleTweaks.filter((t) => t.verify_status === "DRIFT").length,
    [toggleTweaks]
  );

  const isBatchRunning = presetProgress !== null;

  useEffect(() => {
    if (revertableCount === 0 || isBatchRunning) {
      setConfirmRevertAll(false);
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
        confirmTimerRef.current = null;
      }
    }
  }, [revertableCount, isBatchRunning]);

  const categoryCounts = useMemo(() => {
    const counts: Record<TweakCategoryFilter, number> = {
      all: tweaks.length,
      Power: 0,
      System: 0,
      Gaming: 0,
      Network: 0,
      Cleanup: 0,
    };
    for (const item of tweaks) {
      counts[item.category] += 1;
    }
    return counts;
  }, [tweaks]);

  const filteredTweaks = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return tweaks.filter((item) => {
      if (activeCategory !== "all" && item.category !== activeCategory) {
        return false;
      }
      if (!normalized) return true;
      return (
        item.title.toLowerCase().includes(normalized) ||
        item.description.toLowerCase().includes(normalized) ||
        item.category.toLowerCase().includes(normalized) ||
        item.apply_cmd.toLowerCase().includes(normalized) ||
        item.revert_cmd.toLowerCase().includes(normalized) ||
        item.check_cmd.toLowerCase().includes(normalized)
      );
    });
  }, [tweaks, activeCategory, query]);

  const toggleCode = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleCopy = async (copyId: string, text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedKey(copyId);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey(null);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      // clipboard API may be unavailable in restricted contexts
    }
  };

  const handleRevertAllClick = () => {
    if (isBatchRunning || revertableCount === 0) return;
    if (!confirmRevertAll) {
      setConfirmRevertAll(true);
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
      confirmTimerRef.current = window.setTimeout(() => {
        setConfirmRevertAll(false);
        confirmTimerRef.current = null;
      }, 4000);
      return;
    }

    if (confirmTimerRef.current !== null) {
      window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setConfirmRevertAll(false);
    onRevertAll();
  };

  return (
    <div className="p-5 space-y-4 max-w-[1440px] mx-auto">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-on-surface leading-tight">
              Твики Windows
            </h1>
            <span
              title={`Переключаемые твики: ${appliedCount} из ${toggleTweaks.length}${actionCount > 0 ? `; разовые действия очистки: ${actionCount}` : ""}`}
              className="h-6 px-2.5 rounded-full bg-secondary-container text-on-secondary-container tabular-nums text-[11px] font-medium inline-flex items-center"
            >
              {appliedCount} / {toggleTweaks.length} вкл
              {actionCount > 0 ? ` · +${actionCount} действия` : ""}
            </span>
            {driftCount > 0 ? (
              <span className="h-6 px-2.5 rounded-full bg-error-container text-on-error-container tabular-nums text-[11px] font-medium inline-flex items-center">
                DRIFT: {driftCount}
              </span>
            ) : null}
          </div>
          <p className="text-[13px] text-on-surface-variant">
            Прозрачные PowerShell-твики с просмотром кода и откатом
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {presetProgress ? (
            <div className="h-9 px-3.5 rounded-full bg-surface-container inline-flex items-center gap-2 tabular-nums text-[12px] text-on-surface whitespace-nowrap shrink-0">
              <Loader2
                size={14}
                strokeWidth={1.75}
                className="animate-spin text-primary shrink-0"
              />
              <span>
                Выполняется {presetProgress.current}/{presetProgress.total}...
              </span>
            </div>
          ) : null}

          <button
            type="button"
            onClick={onApplySafePreset}
            disabled={
              isBatchRunning ||
              loading ||
              busyIds.size > 0 ||
              hasUncheckedToggles ||
              pendingSafeCount === 0
            }
            title={
              hasUncheckedToggles
                ? "Требуется сканирование состояния твиков"
                : undefined
            }
            className="h-9 px-4 rounded-full bg-primary text-on-primary hover:opacity-90 text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-opacity duration-150 disabled:opacity-40"
          >
            <span>
              {hasUncheckedToggles
                ? "Требуется сканирование"
                : "Применить Safe-пресет"}
            </span>
          </button>

          <button
            type="button"
            onClick={handleRevertAllClick}
            disabled={
              isBatchRunning ||
              loading ||
              busyIds.size > 0 ||
              anyNetworkBusy ||
              revertableCount === 0
            }
            title="Откатить твики (включая сетевые), применённые через ForceOpti"
            className={[
              "h-9 px-4 rounded-full text-[12px] font-medium inline-flex items-center whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-40",
              confirmRevertAll
                ? "bg-warn-container text-warn"
                : "bg-surface-high hover:bg-surface-highest text-on-surface",
            ].join(" ")}
          >
            {confirmRevertAll
              ? `Подтвердить откат (${revertableCount})?`
              : "Откатить всё"}
          </button>

          <button
            type="button"
            onClick={onRefreshBaseline}
            disabled={loading || isBatchRunning || busyIds.size > 0}
            title="Обновить базовый снимок состояния твиков"
            className="h-9 px-4 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface-variant hover:text-on-surface inline-flex items-center whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
          >
            <span>Базовый снимок</span>
          </button>

          <button
            type="button"
            onClick={onVerifyTweaks}
            disabled={loading || verifying || isBatchRunning}
            title="Проверить реальное состояние реестра, служб и powercfg"
            className="h-9 px-4 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
          >
            {verifying ? (
              <Loader2
                size={14}
                strokeWidth={1.75}
                className="animate-spin text-primary shrink-0"
              />
            ) : (
              <ShieldCheck
                size={14}
                strokeWidth={1.75}
                className="text-ok shrink-0"
              />
            )}
            <span>Проверить</span>
          </button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading || verifying || isBatchRunning}
            className="h-9 px-4 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
          >
            <RefreshCw
              size={14}
              strokeWidth={1.75}
              className={
                loading
                  ? "animate-spin text-primary shrink-0"
                  : "text-on-surface-variant shrink-0"
              }
            />
            <span>Обновить</span>
          </button>
        </div>
      </header>

      {!isAdmin ? (
        <div className="bg-error-container text-on-error-container rounded-[16px] px-4 py-2.5 flex items-center gap-2.5 text-[12px]">
          <span>
            Режим пользователя: для системных параметров HKLM и точки
            восстановления требуются права администратора
          </span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Категории твиков"
          className="fo-surface bg-surface-container rounded-full p-1 inline-flex items-center gap-0.5 flex-wrap"
        >
          {FILTER_TABS.map(({ id, label }) => {
            const isSelected = activeCategory === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => onSelectCategory(id)}
                className={[
                  "h-8 px-3.5 rounded-full text-[12px] font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors duration-150",
                  isSelected
                    ? "bg-primary-container text-on-primary-container"
                    : "text-on-surface-variant hover:text-on-surface hover:bg-surface-high/60",
                ].join(" ")}
              >
                <span>{label}</span>
                <span className="tabular-nums text-[11px] opacity-75">
                  {categoryCounts[id]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-[260px]">
          <Search
            size={14}
            strokeWidth={1.75}
            className="text-on-surface-variant absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по названию или команде"
            aria-label="Поиск по названию или команде"
            className="h-9 w-full rounded-full bg-surface-high pl-9 pr-4 text-[12px] text-on-surface placeholder:text-on-surface-variant focus:outline-none"
          />
        </div>
      </div>

      <section className="fo-surface bg-surface-container rounded-[24px] divide-y divide-outline-variant/40 overflow-hidden">
        {loading && tweaks.length === 0 ? (
          <div className="px-5 py-10 text-center text-[13px] text-on-surface-variant">
            Чтение текущего состояния твиков...
          </div>
        ) : filteredTweaks.length === 0 ? (
          <div className="px-5 py-10 text-center text-[13px] text-on-surface-variant">
            По выбранному фильтру ничего не найдено
          </div>
        ) : (
          filteredTweaks.map((tweak) => {
            const isBusy = busyIds.has(tweak.id);
            const isExpanded = expandedIds.has(tweak.id);
            const isSafe = tweak.risk === "safe";
            const isAction = tweak.kind === "action";
            const actionResult = actionResults[tweak.id];
            const guardWarning = getHardwareGuardWarning(tweak.id, hardware);
            const codeBlocks = isAction
              ? ACTION_CODE_BLOCKS
              : TOGGLE_CODE_BLOCKS;

            return (
              <article key={tweak.id} className="min-w-0">
                <div className="px-5 py-4 flex items-start justify-between gap-4 hover:bg-surface-high/40 transition-colors duration-150">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-[14px] font-medium text-on-surface leading-snug">
                        {tweak.title}
                      </h2>
                      <span className="h-5 px-2 rounded-full bg-surface-high text-[10px] font-medium text-on-surface-variant inline-flex items-center">
                        {tweak.category}
                      </span>
                      <span
                        className={[
                          "h-5 px-2.5 rounded-full text-[10px] font-semibold inline-flex items-center",
                          isSafe
                            ? "bg-ok-container text-ok"
                            : "bg-warn-container text-warn",
                        ].join(" ")}
                      >
                        {isSafe ? "SAFE" : "MODERATE"}
                      </span>
                      {!isAction ? (
                        <span
                          className={[
                            "h-5 px-2.5 rounded-full text-[10px] font-semibold inline-flex items-center",
                            tweak.verify_status === "VERIFIED"
                              ? "bg-ok-container text-ok"
                              : tweak.verify_status === "DRIFT"
                                ? "bg-error-container text-on-error-container"
                                : tweak.verify_status === "PRE_EXISTING"
                                  ? "bg-secondary-container text-on-secondary-container"
                                  : "bg-surface-high text-on-surface-variant",
                          ].join(" ")}
                        >
                          {tweak.verify_status === "PRE_EXISTING"
                            ? "PRE-EXISTING"
                            : tweak.verify_status}
                        </span>
                      ) : null}
                      {tweak.requires_reboot ? (
                        <span className="h-5 px-2.5 rounded-full bg-surface-high text-[10px] font-medium text-on-surface-variant inline-flex items-center">
                          REBOOT
                        </span>
                      ) : null}
                    </div>

                    <p className="text-[12px] text-on-surface-variant mt-1 leading-[1.5]">
                      {tweak.description}
                    </p>

                    {guardWarning ? (
                      <div className="mt-2 inline-flex items-center gap-1.5 rounded-[12px] bg-warn-container px-3 py-1.5 text-[11px] text-warn">
                        <AlertTriangle
                          size={12}
                          strokeWidth={1.75}
                          className="shrink-0"
                        />
                        <span>{guardWarning}</span>
                      </div>
                    ) : null}

                    {isAction && actionResult ? (
                      <div className="mt-2 inline-flex items-center gap-1.5 tabular-nums text-[12px]">
                        <span
                          className={
                            actionResult.success
                              ? "px-2.5 py-0.5 rounded-full bg-ok-container text-ok"
                              : "px-2.5 py-0.5 rounded-full bg-error-container text-on-error-container"
                          }
                        >
                          {actionResult.text}
                        </span>
                      </div>
                    ) : null}

                    {!isAction && !tweak.status_checked && tweak.status_error ? (
                      <p className="text-[11px] text-error mt-2 break-words">
                        Статус не проверен: {tweak.status_error}
                      </p>
                    ) : null}
                  </div>

                  <div className="shrink-0 flex items-center gap-2.5 pt-0.5">
                    {isBusy && !isAction ? (
                      <Loader2
                        size={14}
                        strokeWidth={1.75}
                        className="animate-spin text-primary shrink-0"
                        aria-label="Выполнение команды"
                      />
                    ) : null}

                    <button
                      type="button"
                      onClick={() => toggleCode(tweak.id)}
                      aria-expanded={isExpanded}
                      title="Command Preview: точные команды применения и отката"
                      className={[
                        "h-8 px-3 rounded-full text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150",
                        isExpanded
                          ? "bg-primary-container text-on-primary-container"
                          : "bg-surface-high hover:bg-surface-highest text-on-surface-variant hover:text-on-surface",
                      ].join(" ")}
                    >
                      <Eye size={13} strokeWidth={1.75} />
                      <span>Preview</span>
                    </button>

                    {isAction ? (
                      <button
                        type="button"
                        disabled={isBusy || isBatchRunning}
                        onClick={() => onRunActionTweak(tweak)}
                        className="h-8 px-4 rounded-full bg-primary-container hover:bg-primary text-on-primary-container hover:text-on-primary text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
                      >
                        {isBusy ? (
                          <>
                            <Loader2
                              size={12}
                              strokeWidth={1.75}
                              className="animate-spin shrink-0"
                            />
                            <span>
                              {tweak.category === "Cleanup"
                                ? "Очистка..."
                                : "Выполнение..."}
                            </span>
                          </>
                        ) : (
                          <span>
                            {tweak.category === "Cleanup"
                              ? "Очистить"
                              : "Выполнить"}
                          </span>
                        )}
                      </button>
                    ) : (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={tweak.enabled}
                        aria-label={tweak.title}
                        disabled={isBusy || isBatchRunning}
                        onClick={() => onToggleTweak(tweak)}
                        className={[
                          "w-11 h-6 rounded-full p-[3px] relative inline-flex items-center transition-colors duration-150 disabled:opacity-50",
                          tweak.enabled
                            ? "bg-primary"
                            : "bg-surface-highest",
                        ].join(" ")}
                      >
                        <span
                          aria-hidden="true"
                          className={[
                            "block w-[18px] h-[18px] rounded-full transition-transform duration-150",
                            tweak.enabled
                              ? "bg-on-primary translate-x-5"
                              : "bg-on-surface-variant translate-x-0",
                          ].join(" ")}
                        />
                      </button>
                    )}
                  </div>
                </div>

                {isExpanded ? (
                  <div className="bg-surface-low px-5 py-4 space-y-3">
                    {codeBlocks.map(({ key, label, fieldName }) => {
                      const copyId = `${tweak.id}:${key}`;
                      const isCopied = copiedKey === copyId;
                      const commandText = tweak[key];

                      return (
                        <div key={key} className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="inline-flex items-center gap-2">
                              <span className="text-[12px] font-medium text-on-surface">
                                {label}
                              </span>
                              <span className="font-mono text-[11px] text-on-surface-variant">
                                {fieldName}
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() => void handleCopy(copyId, commandText)}
                              className="h-7 px-3 rounded-full bg-surface-high hover:bg-surface-highest text-[11px] text-on-surface-variant hover:text-on-surface inline-flex items-center gap-1.5 transition-colors duration-150"
                            >
                              {isCopied ? (
                                <Check
                                  size={13}
                                  strokeWidth={1.75}
                                  className="text-ok shrink-0"
                                />
                              ) : (
                                <Copy
                                  size={13}
                                  strokeWidth={1.75}
                                  className="shrink-0"
                                />
                              )}
                              <span>
                                {isCopied ? "Скопировано" : "Копировать"}
                              </span>
                            </button>
                          </div>

                          <pre className="font-mono text-[12px] leading-[1.55] text-on-surface overflow-x-auto whitespace-pre-wrap break-words bg-surface-container rounded-[16px] p-3.5 select-text">
                            {commandText}
                          </pre>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
