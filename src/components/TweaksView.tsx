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
  PresetProgress,
  TweakCategory,
  TweakWithStatus,
} from "../types/contract";

export interface TweaksViewProps {
  tweaks: TweakWithStatus[];
  loading: boolean;
  verifying: boolean;
  busyIds: Set<string>;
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

type CategoryFilter = "all" | TweakCategory;

const FILTER_TABS: { id: CategoryFilter; label: string }[] = [
  { id: "all", label: "Все" },
  { id: "Power", label: "Power" },
  { id: "System", label: "System" },
  { id: "Gaming", label: "Gaming" },
  { id: "Network", label: "Network" },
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
  loading,
  verifying,
  busyIds,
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
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>("all");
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

  const revertableCount = useMemo(
    () => toggleTweaks.filter((t) => t.enabled && t.applied_by_app).length,
    [toggleTweaks]
  );

  const pendingSafeCount = useMemo(
    () =>
      toggleTweaks.filter((t) => t.risk === "safe" && !t.enabled).length,
    [toggleTweaks]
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
    const counts: Record<CategoryFilter, number> = {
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
    <div className="p-6 space-y-4 max-w-[1440px]">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-baseline gap-3">
            <h1 className="text-[22px] font-medium text-[#EDEDED] tracking-[-0.02em] leading-tight">
              Tweaks
            </h1>
            <span className="font-mono tabular-nums text-[12px] text-[#A1A1AA]">
              {appliedCount} / {toggleTweaks.length} применено
            </span>
            {driftCount > 0 ? (
              <span className="font-mono tabular-nums text-[12px] text-[#F59E0B]">
                DRIFT: {driftCount}
              </span>
            ) : null}
          </div>
          <p className="text-[13px] text-[#A1A1AA]">
            Прозрачные PowerShell-твики с просмотром кода и откатом
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {presetProgress ? (
            <div className="h-8 px-3 rounded-[6px] border border-[#222226] bg-[#111113] inline-flex items-center gap-2 font-mono tabular-nums text-[12px] text-[#EDEDED]">
              <Loader2
                size={14}
                strokeWidth={1.5}
                className="animate-spin text-[#B8FF00] shrink-0"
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
              pendingSafeCount === 0
            }
            className="h-8 px-3 rounded-[6px] bg-[#B8FF00] text-[#09090B] hover:bg-[#c8ff33] text-[12px] font-medium inline-flex items-center gap-1.5 transition-[background-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-40"
          >
            <span>Применить Safe-пресет</span>
          </button>

          <button
            type="button"
            onClick={handleRevertAllClick}
            disabled={
              isBatchRunning ||
              loading ||
              busyIds.size > 0 ||
              revertableCount === 0
            }
            title="Откатить только твики, применённые через ForceOpti"
            className={[
              "h-8 px-3 rounded-[6px] border text-[12px] font-medium inline-flex items-center transition-[background-color,border-color,color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-40",
              confirmRevertAll
                ? "border-[#F59E0B]/60 bg-[#18181B] text-[#F59E0B]"
                : "border-[#222226] bg-[#111113] hover:bg-[#18181B] hover:border-[#303036] text-[#EDEDED]",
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
            className="h-8 px-3 rounded-[6px] border border-[#222226] bg-[#111113] hover:bg-[#18181B] hover:border-[#303036] text-[12px] font-medium text-[#A1A1AA] hover:text-[#EDEDED] inline-flex items-center transition-[background-color,border-color,color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-50"
          >
            <span>Обновить базовый снимок</span>
          </button>

          <button
            type="button"
            onClick={onVerifyTweaks}
            disabled={loading || verifying || isBatchRunning}
            title="Проверить реальное состояние реестра, служб и powercfg"
            className="h-8 px-3 rounded-[6px] border border-[#222226] bg-[#111113] hover:bg-[#18181B] hover:border-[#303036] text-[12px] font-medium text-[#EDEDED] inline-flex items-center gap-2 transition-[background-color,border-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-50"
          >
            {verifying ? (
              <Loader2
                size={14}
                strokeWidth={1.5}
                className="animate-spin text-[#B8FF00] shrink-0"
              />
            ) : (
              <ShieldCheck
                size={14}
                strokeWidth={1.5}
                className="text-[#4CC38A] shrink-0"
              />
            )}
            <span>Verify</span>
          </button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading || verifying || isBatchRunning}
            className="h-8 px-3 rounded-[6px] border border-[#222226] bg-[#111113] hover:bg-[#18181B] hover:border-[#303036] text-[12px] font-medium text-[#EDEDED] inline-flex items-center gap-2 transition-[background-color,border-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-50"
          >
            <RefreshCw
              size={14}
              strokeWidth={1.5}
              className={
                loading
                  ? "animate-spin text-[#B8FF00] shrink-0"
                  : "text-[#A1A1AA] shrink-0"
              }
            />
            <span>Обновить</span>
          </button>
        </div>
      </header>

      {!isAdmin ? (
        <div className="border border-[#222226] bg-[#111113] rounded-[6px] px-3 py-2 flex items-center gap-2 text-[12px] text-[#A1A1AA]">
          <span
            aria-hidden="true"
            className="w-1.5 h-1.5 rounded-full bg-[#E5484D] shrink-0"
          />
          <span>
            Режим пользователя. Для системных параметров HKLM и точки
            восстановления требуются права администратора.
          </span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Категории твиков"
          className="flex items-center gap-1"
        >
          {FILTER_TABS.map(({ id, label }) => {
            const isSelected = activeCategory === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActiveCategory(id)}
                className={[
                  "h-8 px-3 rounded-[6px] border text-[12px] font-medium inline-flex items-center gap-2 transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
                  isSelected
                    ? "bg-[#18181B] border-[#303036] text-[#EDEDED]"
                    : "bg-[#09090B] border-transparent text-[#A1A1AA] hover:text-[#EDEDED] hover:bg-[#111113]",
                ].join(" ")}
              >
                {isSelected ? (
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-[#B8FF00] shrink-0"
                  />
                ) : null}
                <span>{label}</span>
                <span className="font-mono tabular-nums text-[11px] text-[#71717A]">
                  {categoryCounts[id]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-[240px]">
          <Search
            size={14}
            strokeWidth={1.5}
            className="text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по названию или команде"
            aria-label="Поиск по названию или команде"
            className="h-8 w-full rounded-[6px] border border-[#222226] bg-[#111113] pl-8 pr-3 text-[13px] text-[#EDEDED] placeholder:text-[#71717A] hover:border-[#303036] focus:border-[#B8FF00] focus:outline-none transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
          />
        </div>
      </div>

      <section className="fo-surface fo-card bg-[#111113] border border-[#222226] rounded-[8px] divide-y divide-[#222226] overflow-hidden">
        {loading && tweaks.length === 0 ? (
          <div className="px-4 py-8 text-center font-mono text-[12px] text-[#71717A]">
            Чтение текущего состояния твиков...
          </div>
        ) : filteredTweaks.length === 0 ? (
          <div className="px-4 py-8 text-center text-[13px] text-[#71717A]">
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
                <div className="px-4 py-4 flex items-start justify-between gap-4 hover:bg-[#18181B]/40 transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-[14px] font-medium text-[#EDEDED] leading-snug">
                        {tweak.title}
                      </h2>
                      <span className="font-mono text-[11px] text-[#71717A]">
                        {tweak.category}
                      </span>
                      <span
                        className="h-5 px-2 rounded-[4px] border border-[#222226] bg-[#09090B] font-mono text-[11px] tracking-[0.02em] inline-flex items-center gap-1.5"
                        style={{
                          color: isSafe ? "#EDEDED" : "#F59E0B",
                        }}
                      >
                        <span
                          aria-hidden="true"
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{
                            backgroundColor: isSafe ? "#4CC38A" : "#F59E0B",
                          }}
                        />
                        {isSafe ? "SAFE" : "MODERATE"}
                      </span>
                      {!isAction ? (
                        <span
                          className="h-5 px-2 rounded-[4px] border border-[#222226] bg-[#09090B] font-mono text-[11px] tracking-[0.02em] inline-flex items-center gap-1.5"
                          style={{
                            color:
                              tweak.verify_status === "VERIFIED"
                                ? "#4CC38A"
                                : tweak.verify_status === "DRIFT"
                                  ? "#F59E0B"
                                  : tweak.verify_status === "PRE_EXISTING"
                                    ? "#A1A1AA"
                                    : "#71717A",
                          }}
                        >
                          <span
                            aria-hidden="true"
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{
                              backgroundColor:
                                tweak.verify_status === "VERIFIED"
                                  ? "#4CC38A"
                                  : tweak.verify_status === "DRIFT"
                                    ? "#F59E0B"
                                    : tweak.verify_status === "PRE_EXISTING"
                                      ? "#A1A1AA"
                                      : "#71717A",
                            }}
                          />
                          {tweak.verify_status === "PRE_EXISTING"
                            ? "PRE-EXISTING"
                            : tweak.verify_status}
                        </span>
                      ) : null}
                      {tweak.requires_reboot ? (
                        <span className="h-5 px-2 rounded-[4px] border border-[#222226] bg-[#09090B] font-mono text-[11px] tracking-[0.02em] text-[#A1A1AA] inline-flex items-center">
                          REBOOT
                        </span>
                      ) : null}
                    </div>

                    <p className="text-[13px] text-[#A1A1AA] mt-1 leading-[1.45]">
                      {tweak.description}
                    </p>

                    {guardWarning ? (
                      <div className="mt-2 inline-flex items-center gap-1.5 rounded-[4px] border border-[#F59E0B]/35 bg-[#09090B] px-2 py-1 text-[11px] text-[#F59E0B]">
                        <AlertTriangle
                          size={12}
                          strokeWidth={1.5}
                          className="shrink-0"
                        />
                        <span>{guardWarning}</span>
                      </div>
                    ) : null}

                    {isAction && actionResult ? (
                      <div className="mt-2 inline-flex items-center gap-1.5 font-mono tabular-nums text-[12px]">
                        <span
                          aria-hidden="true"
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{
                            backgroundColor: actionResult.success
                              ? "#4CC38A"
                              : "#E5484D",
                          }}
                        />
                        <span
                          style={{
                            color: actionResult.success ? "#4CC38A" : "#E5484D",
                          }}
                        >
                          {actionResult.text}
                        </span>
                      </div>
                    ) : null}

                    {!isAction && !tweak.status_checked && tweak.status_error ? (
                      <p className="font-mono text-[11px] text-[#E5484D] mt-2 break-words">
                        Статус не проверен: {tweak.status_error}
                      </p>
                    ) : null}
                  </div>

                  <div className="shrink-0 flex items-center gap-2 pt-0.5">
                    {isBusy && !isAction ? (
                      <Loader2
                        size={14}
                        strokeWidth={1.5}
                        className="animate-spin text-[#B8FF00] shrink-0"
                        aria-label="Выполнение команды"
                      />
                    ) : null}

                    <button
                      type="button"
                      onClick={() => toggleCode(tweak.id)}
                      aria-expanded={isExpanded}
                      title="Command Preview: точные команды применения и отката"
                      className={[
                        "h-7 px-2 rounded-[6px] border font-mono text-[12px] inline-flex items-center gap-1.5 transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98]",
                        isExpanded
                          ? "border-[#B8FF00]/60 bg-[#18181B] text-[#B8FF00]"
                          : "border-[#222226] bg-[#09090B] text-[#A1A1AA] hover:text-[#EDEDED] hover:border-[#303036]",
                      ].join(" ")}
                    >
                      <Eye size={13} strokeWidth={1.5} />
                      <span>Preview</span>
                    </button>

                    {isAction ? (
                      <button
                        type="button"
                        disabled={isBusy || isBatchRunning}
                        onClick={() => onRunActionTweak(tweak)}
                        className="h-7 px-3 rounded-[6px] border border-[#303036] bg-[#18181B] hover:bg-[#222226] hover:border-[#B8FF00]/60 text-[12px] font-medium text-[#EDEDED] inline-flex items-center gap-1.5 transition-[background-color,border-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-50"
                      >
                        {isBusy ? (
                          <>
                            <Loader2
                              size={12}
                              strokeWidth={1.5}
                              className="animate-spin text-[#B8FF00] shrink-0"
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
                          "w-10 h-5 rounded-[4px] border p-[2px] relative inline-flex items-center transition-[background-color,border-color,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] disabled:opacity-50",
                          tweak.enabled
                            ? "bg-[#B8FF00] border-[#B8FF00]"
                            : "bg-[#18181B] border-[#303036]",
                        ].join(" ")}
                      >
                        <span
                          aria-hidden="true"
                          className={[
                            "block w-[14px] h-[14px] rounded-[2px] transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
                            tweak.enabled
                              ? "bg-[#09090B] translate-x-5"
                              : "bg-[#71717A] translate-x-0",
                          ].join(" ")}
                        />
                      </button>
                    )}
                  </div>
                </div>

                {isExpanded ? (
                  <div className="bg-[#09090B] border-t border-[#222226] px-4 py-3 space-y-3">
                    {codeBlocks.map(({ key, label, fieldName }) => {
                      const copyId = `${tweak.id}:${key}`;
                      const isCopied = copiedKey === copyId;
                      const commandText = tweak[key];

                      return (
                        <div key={key} className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="inline-flex items-center gap-2">
                              <span className="text-[12px] font-medium text-[#EDEDED]">
                                {label}
                              </span>
                              <span className="font-mono text-[11px] text-[#71717A]">
                                {fieldName}
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() => void handleCopy(copyId, commandText)}
                              className="h-6 px-2 rounded-[4px] border border-[#222226] bg-[#111113] hover:bg-[#18181B] hover:border-[#303036] text-[11px] text-[#A1A1AA] hover:text-[#EDEDED] inline-flex items-center gap-1.5 transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98]"
                            >
                              {isCopied ? (
                                <Check
                                  size={14}
                                  strokeWidth={1.5}
                                  className="text-[#4CC38A] shrink-0"
                                />
                              ) : (
                                <Copy
                                  size={14}
                                  strokeWidth={1.5}
                                  className="text-[#71717A] shrink-0"
                                />
                              )}
                              <span>
                                {isCopied ? "Скопировано" : "Копировать"}
                              </span>
                            </button>
                          </div>

                          <pre className="font-mono text-[12px] leading-[1.55] text-[#EDEDED] overflow-x-auto whitespace-pre-wrap break-words bg-[#111113] border border-[#222226] rounded-[6px] p-3 select-text">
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
