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
  onOpenConsoleDrawer: () => void;
}

const CATEGORIES: TweakCategory[] = [
  "Power",
  "System",
  "Gaming",
  "Network",
  "Cleanup",
];

function LinearProgress({
  percent,
  trackClass = "bg-surface-high",
  fillClass = "bg-primary",
}: {
  percent: number;
  trackClass?: string;
  fillClass?: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <div
      className={`h-1.5 w-full rounded-full overflow-hidden ${trackClass}`}
      aria-hidden="true"
    >
      <div
        className={`h-full rounded-full transition-[width] duration-300 ${fillClass}`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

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
  onOpenConsoleDrawer,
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
    <div className="flex-1 min-h-0 w-full overflow-y-auto">
      <div className="min-h-full flex flex-col p-5 gap-4 max-w-[1440px] w-full mx-auto">
        <section
          aria-label="Ключевые метрики"
          className="grid grid-cols-4 gap-4 shrink-0"
        >
        <div className="fo-surface bg-surface-container rounded-[24px] p-4 flex flex-col justify-between gap-2.5">
          <span className="text-[12px] font-medium text-on-surface-variant">
            CPU
          </span>
          <div
            className={[
              "text-[28px] font-semibold tracking-[-0.015em] tabular-nums leading-none",
              hasStats && stats.cpu_usage > 80 ? "text-error" : "text-on-surface",
            ].join(" ")}
          >
            {hasStats ? `${stats.cpu_usage.toFixed(1)}%` : "—"}
          </div>
          <LinearProgress
            percent={hasStats ? stats.cpu_usage : 0}
            fillClass={hasStats && stats.cpu_usage > 80 ? "bg-error" : "bg-primary"}
          />
          <span className="text-[11px] text-on-surface-variant">
            Общая нагрузка процессора
          </span>
        </div>

        <div className="fo-surface bg-surface-container rounded-[24px] p-4 flex flex-col justify-between gap-2.5">
          <span className="text-[12px] font-medium text-on-surface-variant">
            RAM
          </span>
          <div className="tabular-nums leading-none flex items-baseline gap-1.5">
            <span className="text-[28px] font-semibold tracking-[-0.015em] text-on-surface">
              {hasStats ? stats.ram_used_gb.toFixed(1) : "—"}
            </span>
            {hasStats ? (
              <span className="text-[13px] font-medium text-on-surface-variant">
                GB
              </span>
            ) : null}
          </div>
          <LinearProgress percent={ramPercent} />
          <span className="tabular-nums text-[11px] text-on-surface-variant">
            {hasStats
              ? `из ${stats.ram_total_gb.toFixed(1)} GB (${ramPercent.toFixed(1)}%)`
              : "Ожидание данных"}
          </span>
        </div>

        <div className="fo-surface bg-surface-container rounded-[24px] p-4 flex flex-col justify-between gap-2.5">
          <span className="text-[12px] font-medium text-on-surface-variant">
            Процессы
          </span>
          <div className="text-[28px] font-semibold tracking-[-0.015em] tabular-nums leading-none text-on-surface">
            {hasStats ? stats.process_count : "—"}
          </div>
          <div className="h-1.5 w-full rounded-full bg-surface-high" aria-hidden="true" />
          <span className="text-[11px] text-on-surface-variant">
            Активных процессов Windows
          </span>
        </div>

        <div className="fo-surface-accent bg-primary-container text-on-primary-container rounded-[24px] p-4 flex flex-col justify-between gap-2.5">
          <span className="text-[12px] font-medium text-on-primary-container/80">
            Индекс оптимизации
          </span>
          <div className="text-[28px] font-semibold tracking-[-0.015em] tabular-nums leading-none">
            {tweaksLoading && totalToggleCount === 0
              ? "—"
              : `${optimizationIndex}%`}
          </div>
          <LinearProgress
            percent={
              tweaksLoading && totalToggleCount === 0 ? 0 : optimizationIndex
            }
            trackClass="bg-on-primary-container/20"
            fillClass="bg-on-primary-container"
          />
          <span
            title={`Учитываются только переключаемые твики (${totalToggleCount} из ${tweaks.length}); разовые действия не имеют состояния вкл/выкл`}
            className="tabular-nums text-[11px] text-on-primary-container/85"
          >
            {tweaksLoading && totalToggleCount === 0
              ? "Ожидание проверки"
              : `${appliedCount} / ${totalToggleCount} твиков активно`}
          </span>
        </div>
      </section>

      <section className="grid grid-cols-12 gap-4 flex-1 shrink-0 min-h-[260px]">
        <div className="col-span-8 flex flex-col min-h-[260px] min-w-0">
          <TelemetryChart history={history} />
        </div>

        <aside className="fo-surface col-span-4 bg-surface-container rounded-[24px] p-5 flex flex-col justify-between gap-4 min-h-[260px] min-w-0">
          <div className="space-y-3">
            <h2 className="text-[14px] font-semibold text-on-surface leading-tight">
              Статус системы
            </h2>

            <dl className="divide-y divide-outline-variant/50 text-[12px]">
              <div className="py-2 first:pt-0 flex items-center justify-between gap-3">
                <dt className="text-on-surface-variant">Права сеанса</dt>
                <dd>
                  <span
                    className={[
                      "px-2.5 py-0.5 rounded-full text-[11px] font-semibold",
                      stats.is_admin
                        ? "bg-ok-container text-ok"
                        : "bg-error-container text-on-error-container",
                    ].join(" ")}
                  >
                    {stats.is_admin ? "ADMIN" : "USER"}
                  </span>
                </dd>
              </div>

              <div className="py-2 flex items-center justify-between gap-3">
                <dt className="text-on-surface-variant">Запуск PowerShell</dt>
                <dd className="text-[11px] font-medium text-on-surface-variant">
                  Hidden
                </dd>
              </div>

              <div className="py-2 flex items-center justify-between gap-3">
                <dt className="text-on-surface-variant">Статус твиков</dt>
                <dd
                  title={`Учитываются только переключаемые твики (${totalToggleCount} из ${tweaks.length})`}
                  className="tabular-nums text-[12px] font-medium text-on-surface"
                >
                  {tweaksLoading
                    ? "Обновление..."
                    : `${appliedCount} / ${totalToggleCount}`}
                </dd>
              </div>

              <div className="py-2 last:pb-0 flex items-center justify-between gap-3">
                <dt className="text-on-surface-variant whitespace-nowrap shrink-0">
                  Последняя команда
                </dt>
                <dd className="shrink-0">
                  {lastLog ? (
                    <button
                      type="button"
                      onClick={onOpenConsoleDrawer}
                      className="h-6 px-2.5 rounded-full bg-surface-high hover:bg-surface-highest inline-flex items-center gap-2 tabular-nums text-[11px] whitespace-nowrap shrink-0 transition-colors duration-150"
                    >
                      <span
                        className={
                          (lastLog.level ??
                            (lastLog.result.success ? "ok" : "err")) === "ok"
                            ? "text-ok font-semibold"
                            : (lastLog.level ??
                                  (lastLog.result.success ? "ok" : "err")) ===
                                "warn"
                              ? "text-warn font-semibold"
                              : "text-error font-semibold"
                        }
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
                      <span className="text-on-surface-variant">
                        {lastLog.timestamp}
                      </span>
                    </button>
                  ) : (
                    <span className="text-[11px] text-on-surface-variant">
                      Нет
                    </span>
                  )}
                </dd>
              </div>
            </dl>

            {!stats.is_admin ? (
              <div className="bg-error-container text-on-error-container rounded-[16px] p-3 space-y-2.5">
                <p className="text-[11px] leading-[1.4]">
                  Запуск без прав администратора. Часть системных твиков и
                  точка восстановления требуют повышения прав.
                </p>

                <button
                  type="button"
                  onClick={onRestartAsAdmin}
                  disabled={restartBusy}
                  className="h-8 w-full px-3 rounded-full bg-surface-container/90 hover:bg-surface-container text-[11px] font-medium text-on-surface inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
                >
                  {restartBusy ? (
                    <Loader2
                      size={13}
                      strokeWidth={1.75}
                      className="animate-spin text-primary shrink-0"
                    />
                  ) : (
                    <Shield
                      size={13}
                      strokeWidth={1.75}
                      className="text-on-surface-variant shrink-0"
                    />
                  )}
                  <span>Перезапустить от администратора</span>
                </button>
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onRescanSystem}
              disabled={tweaksLoading}
              className="h-10 px-3 whitespace-nowrap shrink-0 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center justify-center gap-1.5 transition-colors duration-150 disabled:opacity-50"
            >
              <RefreshCw
                size={13}
                strokeWidth={1.75}
                className={
                  tweaksLoading
                    ? "animate-spin text-primary shrink-0"
                    : "text-on-surface-variant shrink-0"
                }
              />
              <span>Сканировать ПК</span>
            </button>

            <button
              type="button"
              onClick={onNavigateTweaks}
              className="h-10 px-3 whitespace-nowrap shrink-0 rounded-full bg-primary text-on-primary text-[12px] font-semibold hover:opacity-90 transition-opacity duration-150"
            >
              Открыть твики
            </button>
          </div>
        </aside>
      </section>

      <section
        aria-label="Сводка по категориям"
        className="shrink-0 grid grid-cols-5 gap-3"
      >
        {CATEGORIES.map((category) => {
          const items = tweaks.filter((t) => t.category === category);
          const toggles = items.filter((t) => t.kind === "toggle");
          const enabled = toggles.filter((t) => t.enabled).length;
          const denominator =
            toggles.length > 0 ? toggles.length : items.length;
          const pct = denominator > 0 ? (enabled / denominator) * 100 : 0;

          return (
            <button
              key={category}
              type="button"
              onClick={onNavigateTweaks}
              className="fo-surface rounded-[20px] bg-surface-container hover:bg-surface-high px-4 pt-3 pb-4 text-left flex flex-col gap-2.5 transition-colors duration-150"
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span className="text-[13px] font-medium text-on-surface">
                  {category}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-secondary-container text-on-secondary-container tabular-nums text-[11px] font-medium">
                  {enabled} / {denominator}
                </span>
              </div>
              <LinearProgress
                percent={pct}
                trackClass="bg-surface-high"
                fillClass={enabled > 0 ? "bg-primary" : "bg-on-surface-variant/30"}
              />
            </button>
          );
        })}
      </section>
      </div>
    </div>
  );
}
