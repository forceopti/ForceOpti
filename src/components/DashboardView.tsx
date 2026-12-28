import { Loader2, RefreshCw, Shield } from "lucide-react";
import type {
  ConsoleLogEntry,
  SystemStats,
  TweakCategory,
  TweakWithStatus,
} from "../types/contract";
import { TelemetryChart, type TelemetrySample } from "./TelemetryChart";

export interface DashboardViewProps {
  stats: SystemStats;
  history: TelemetrySample[];
  tweaks: TweakWithStatus[];
  tweaksLoading: boolean;
  lastLog: ConsoleLogEntry | null;
  restartBusy: boolean;
  onRestartAsAdmin: () => void;
  onRescanSystem: () => void;
  onNavigateTweaks: () => void;
  onNavigateConsole: () => void;
}

const CATEGORIES: TweakCategory[] = [
  "Power",
  "System",
  "Gaming",
  "Network",
  "Cleanup",
];

export function DashboardView({
  stats,
  history,
  tweaks,
  tweaksLoading,
  lastLog,
  restartBusy,
  onRestartAsAdmin,
  onRescanSystem,
  onNavigateTweaks,
  onNavigateConsole,
}: DashboardViewProps) {
  const hasStats = stats.ram_total_gb > 0;
  const ramPercent = hasStats
    ? Math.max(0, Math.min(100, (stats.ram_used_gb / stats.ram_total_gb) * 100))
    : 0;
  const toggleTweaks = tweaks.filter((t) => t.kind === "toggle");
  const appliedCount = toggleTweaks.filter((t) => t.enabled).length;
  const totalToggleCount = toggleTweaks.length;
  const optimizationIndex =
    totalToggleCount > 0
      ? Math.round((appliedCount / totalToggleCount) * 100)
      : 0;

  return (
    <div className="p-4 space-y-3 max-w-[1440px]">
      <header className="flex items-baseline justify-between gap-4">
        <h1 className="text-[20px] font-medium text-[#EDEDED] tracking-[-0.02em] leading-tight">
          Dashboard
        </h1>
        <p className="text-[12px] text-[#A1A1AA]">
          Сводка ресурсов и состояния системы
        </p>
      </header>

      <section
        aria-label="Ключевые метрики"
        className="grid grid-cols-4 gap-3"
      >
        <div className="fo-surface fo-card bg-[#111113] border border-[#222226] rounded-[8px] px-4 py-3 flex flex-col justify-between gap-2">
          <span className="text-[12px] text-[#A1A1AA]">Загрузка CPU</span>
          <div className="font-mono tabular-nums text-[26px] font-medium tracking-[-0.02em] leading-none text-[#EDEDED]">
            {hasStats ? `${stats.cpu_usage.toFixed(1)}%` : "—"}
          </div>
          <span className="text-[12px] text-[#71717A]">
            Общая нагрузка процессора
          </span>
        </div>

        <div className="fo-surface fo-card bg-[#111113] border border-[#222226] rounded-[8px] px-4 py-3 flex flex-col justify-between gap-2">
          <span className="text-[12px] text-[#A1A1AA]">Память RAM</span>
          <div className="font-mono tabular-nums leading-none flex items-baseline gap-1.5">
            <span className="text-[26px] font-medium tracking-[-0.02em] text-[#EDEDED]">
              {hasStats ? stats.ram_used_gb.toFixed(1) : "—"}
            </span>
            {hasStats ? (
              <span className="text-[13px] text-[#71717A]">GB</span>
            ) : null}
          </div>
          <span className="font-mono tabular-nums text-[12px] text-[#71717A]">
            {hasStats
              ? `из ${stats.ram_total_gb.toFixed(1)} GB (${ramPercent.toFixed(1)}%)`
              : "Ожидание данных"}
          </span>
        </div>

        <div className="fo-surface fo-card bg-[#111113] border border-[#222226] rounded-[8px] px-4 py-3 flex flex-col justify-between gap-2">
          <span className="text-[12px] text-[#A1A1AA]">Процессы</span>
          <div className="font-mono tabular-nums text-[26px] font-medium tracking-[-0.02em] leading-none text-[#EDEDED]">
            {hasStats ? stats.process_count : "—"}
          </div>
          <span className="text-[12px] text-[#71717A]">
            Активных процессов Windows
          </span>
        </div>

        <div className="fo-surface fo-card bg-[#111113] border border-[#222226] rounded-[8px] px-4 py-3 flex flex-col justify-between gap-2">
          <span className="text-[12px] text-[#A1A1AA]">Индекс оптимизации</span>
          <div
            className="font-mono tabular-nums text-[26px] font-medium tracking-[-0.02em] leading-none"
            style={{
              color:
                !tweaksLoading && optimizationIndex > 0
                  ? "#B8FF00"
                  : "#EDEDED",
            }}
          >
            {tweaksLoading && totalToggleCount === 0
              ? "—"
              : `${optimizationIndex}%`}
          </div>
          <span className="font-mono tabular-nums text-[12px] text-[#71717A]">
            {tweaksLoading && totalToggleCount === 0
              ? "Ожидание проверки"
              : `${appliedCount} / ${totalToggleCount} твиков активно`}
          </span>
        </div>
      </section>

      <section className="grid grid-cols-12 gap-4 items-stretch">
        <div className="col-span-8 flex min-w-0">
          <TelemetryChart history={history} />
        </div>

        <aside className="fo-surface fo-card col-span-4 bg-[#111113] border border-[#222226] rounded-[8px] p-4 flex flex-col justify-between gap-3 min-w-0">
          <div className="space-y-3">
            <h2 className="text-[14px] font-medium text-[#EDEDED] leading-tight">
              Статус системы
            </h2>

            <dl className="divide-y divide-[#222226] text-[13px]">
              <div className="py-2 first:pt-0 flex items-center justify-between gap-3">
                <dt className="text-[#A1A1AA]">Права сеанса</dt>
                <dd className="inline-flex items-center gap-1.5 font-mono text-[12px] tracking-[0.02em] text-[#EDEDED]">
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{
                      backgroundColor: stats.is_admin ? "#4CC38A" : "#E5484D",
                    }}
                  />
                  {stats.is_admin ? "ADMIN" : "USER"}
                </dd>
              </div>

              <div className="py-2 flex items-center justify-between gap-3">
                <dt className="text-[#A1A1AA]">Запуск PowerShell</dt>
                <dd className="font-mono text-[12px] text-[#A1A1AA]">Hidden</dd>
              </div>

              <div className="py-2 flex items-center justify-between gap-3">
                <dt className="text-[#A1A1AA]">Статус твиков</dt>
                <dd className="font-mono tabular-nums text-[12px] text-[#EDEDED]">
                  {tweaksLoading
                    ? "Обновление..."
                    : `${appliedCount} / ${totalToggleCount}`}
                </dd>
              </div>

              <div className="py-2 last:pb-0 flex items-center justify-between gap-3">
                <dt className="text-[#A1A1AA] whitespace-nowrap shrink-0">
                  Последняя команда
                </dt>
                <dd className="shrink-0">
                  {lastLog ? (
                    <button
                      type="button"
                      onClick={onNavigateConsole}
                      className="inline-flex items-center gap-2 font-mono tabular-nums text-[12px] whitespace-nowrap shrink-0 hover:opacity-80 transition-opacity duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
                    >
                      <span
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
                      <span className="text-[#71717A]">
                        {lastLog.timestamp}
                      </span>
                    </button>
                  ) : (
                    <span className="font-mono text-[12px] text-[#71717A]">
                      Нет
                    </span>
                  )}
                </dd>
              </div>
            </dl>

            {!stats.is_admin ? (
              <div className="border border-[#222226] bg-[#09090B] rounded-[6px] p-3 space-y-2.5">
                <div className="flex items-start gap-2 text-[12px] leading-[1.4] text-[#A1A1AA]">
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-[#E5484D] shrink-0 mt-[5px]"
                  />
                  <p>
                    Запуск без прав администратора. Часть системных твиков и
                    точка восстановления требуют повышения прав.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={onRestartAsAdmin}
                  disabled={restartBusy}
                  className="h-7 w-full px-2.5 rounded-[6px] border border-[#303036] bg-[#18181B] hover:bg-[#222226] hover:border-[#B8FF00]/60 text-[12px] font-medium text-[#EDEDED] inline-flex items-center justify-center gap-2 transition-[background-color,border-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-50"
                >
                  {restartBusy ? (
                    <Loader2
                      size={14}
                      strokeWidth={1.5}
                      className="animate-spin text-[#B8FF00] shrink-0"
                    />
                  ) : (
                    <Shield
                      size={14}
                      strokeWidth={1.5}
                      className="text-[#A1A1AA] shrink-0"
                    />
                  )}
                  <span>Перезапустить от администратора</span>
                </button>
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onRescanSystem}
              disabled={tweaksLoading}
              className="h-8 px-2 whitespace-nowrap shrink-0 rounded-[6px] border border-[#303036] bg-[#18181B] hover:bg-[#222226] text-[12px] font-medium text-[#EDEDED] inline-flex items-center justify-center gap-1.5 transition-[background-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-50"
            >
              <RefreshCw
                size={13}
                strokeWidth={1.5}
                className={
                  tweaksLoading
                    ? "animate-spin text-[#B8FF00] shrink-0"
                    : "text-[#A1A1AA] shrink-0"
                }
              />
              <span>Сканировать ПК</span>
            </button>

            <button
              type="button"
              onClick={onNavigateTweaks}
              className="h-8 px-2 whitespace-nowrap shrink-0 rounded-[6px] bg-[#B8FF00] text-[#09090B] text-[12px] font-medium hover:bg-[#c8ff33] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98]"
            >
              Открыть твики
            </button>
          </div>
        </aside>
      </section>

      <section
        aria-label="Сводка по категориям"
        className="fo-surface fo-card bg-[#111113] border border-[#222226] rounded-[8px] grid grid-cols-5 divide-x divide-[#222226] overflow-hidden"
      >
        {CATEGORIES.map((category) => {
          const items = tweaks.filter((t) => t.category === category);
          const toggles = items.filter((t) => t.kind === "toggle");
          const enabled = toggles.filter((t) => t.enabled).length;
          const denominator =
            toggles.length > 0 ? toggles.length : items.length;
          return (
            <button
              key={category}
              type="button"
              onClick={onNavigateTweaks}
              className="px-3 py-2.5 text-left flex items-center justify-between gap-2 hover:bg-[#18181B] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
            >
              <span className="text-[13px] font-medium text-[#EDEDED]">
                {category}
              </span>
              <span className="font-mono tabular-nums text-[12px]">
                <span
                  style={{
                    color: enabled > 0 ? "#B8FF00" : "#A1A1AA",
                  }}
                >
                  {enabled}
                </span>
                <span className="text-[#71717A]"> / {denominator}</span>
              </span>
            </button>
          );
        })}
      </section>
    </div>
  );
}
