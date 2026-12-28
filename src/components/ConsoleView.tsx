import { Trash2, X } from "lucide-react";
import type { ConsoleLogEntry } from "../types/contract";

export interface ConsoleViewProps {
  logs: ConsoleLogEntry[];
  mode: "full" | "drawer";
  onClear: () => void;
  onCloseDrawer?: () => void;
}

function LogList({ logs }: { logs: ConsoleLogEntry[] }) {
  if (logs.length === 0) {
    return (
      <div className="px-4 py-8 text-[12px] font-mono text-[#71717A]">
        Журнал команд пуст. Примените твик или создайте точку восстановления для
        просмотра вывода.
      </div>
    );
  }

  return (
    <div className="divide-y divide-[#222226]">
      {logs.map((entry) => {
        const hasStdout = entry.result.stdout.trim().length > 0;
        const hasStderr = entry.result.stderr.trim().length > 0;
        const hasCommand = entry.result.executed_cmd.trim().length > 0;
        const level = entry.level ?? (entry.result.success ? "ok" : "err");
        const badgeColor =
          level === "ok"
            ? "#4CC38A"
            : level === "warn"
              ? "#F59E0B"
              : "#E5484D";
        const badgeLabel =
          level === "ok" ? "OK" : level === "warn" ? "WARN" : "ERR";

        return (
          <div
            key={entry.id}
            className="px-4 py-3 font-mono text-[12px] space-y-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="tabular-nums text-[#71717A]">
                {entry.timestamp}
              </span>
              <span
                className="inline-flex items-center gap-1.5 tracking-[0.02em]"
                style={{ color: badgeColor }}
              >
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: badgeColor }}
                />
                {badgeLabel}
              </span>
              <span className="font-sans text-[12px] font-medium text-[#EDEDED]">
                {entry.action}
              </span>
              <span className="tabular-nums text-[#71717A] ml-auto">
                {Math.round(entry.duration_ms)} ms
              </span>
            </div>

            {hasCommand ? (
              <div className="text-[#A1A1AA] break-words whitespace-pre-wrap select-text">
                {`$ ${entry.result.executed_cmd}`}
              </div>
            ) : null}

            {hasStdout ? (
              <div className="text-[#EDEDED] whitespace-pre-wrap break-words pl-3 border-l border-[#222226] select-text">
                {entry.result.stdout}
              </div>
            ) : null}

            {hasStderr ? (
              <div
                className="whitespace-pre-wrap break-words pl-3 select-text border-l"
                style={{
                  color: level === "warn" ? "#F59E0B" : "#E5484D",
                  borderColor:
                    level === "warn"
                      ? "rgba(245, 158, 11, 0.5)"
                      : "rgba(229, 72, 77, 0.5)",
                }}
              >
                {entry.result.stderr}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function ConsoleView({
  logs,
  mode,
  onClear,
  onCloseDrawer,
}: ConsoleViewProps) {
  if (mode === "drawer") {
    return (
      <section
        aria-label="Live Log"
        className="h-[220px] shrink-0 border-t border-[#222226] bg-[#09090B] flex flex-col"
      >
        <div className="h-9 shrink-0 px-4 border-b border-[#222226] flex items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2">
            <span className="text-[12px] font-medium text-[#EDEDED]">
              Live Log
            </span>
            <span className="font-mono tabular-nums text-[11px] text-[#71717A]">
              {logs.length}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClear}
              disabled={logs.length === 0}
              className="h-6 px-2 rounded-[4px] border border-[#222226] bg-[#111113] hover:bg-[#18181B] hover:border-[#303036] text-[11px] text-[#A1A1AA] hover:text-[#EDEDED] inline-flex items-center gap-1.5 transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] disabled:opacity-40"
            >
              <Trash2 size={14} strokeWidth={1.5} />
              <span>Очистить</span>
            </button>
            {onCloseDrawer ? (
              <button
                type="button"
                onClick={onCloseDrawer}
                aria-label="Скрыть Live Log"
                className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#A1A1AA] hover:text-[#EDEDED] hover:bg-[#18181B] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            ) : null}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto">
          <LogList logs={logs} />
        </div>
      </section>
    );
  }

  return (
    <div className="p-6 flex flex-col h-full min-h-0 gap-4 max-w-[1440px]">
      <header className="flex items-end justify-between gap-4 shrink-0">
        <div className="space-y-1">
          <h1 className="text-[22px] font-medium text-[#EDEDED] tracking-[-0.02em] leading-tight">
            Console
          </h1>
          <p className="text-[13px] text-[#A1A1AA]">
            Прозрачный журнал выполненных PowerShell-команд
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono tabular-nums text-[12px] text-[#71717A]">
            Записей: {logs.length}
          </span>
          <button
            type="button"
            onClick={onClear}
            disabled={logs.length === 0}
            className="h-8 px-3 rounded-[6px] border border-[#222226] bg-[#111113] hover:bg-[#18181B] hover:border-[#303036] text-[12px] font-medium text-[#EDEDED] inline-flex items-center gap-2 transition-[background-color,border-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-40"
          >
            <Trash2 size={14} strokeWidth={1.5} className="text-[#A1A1AA]" />
            <span>Очистить</span>
          </button>
        </div>
      </header>

      <section className="fo-surface fo-card flex-1 min-h-0 bg-[#111113] border border-[#222226] rounded-[8px] overflow-y-auto">
        <LogList logs={logs} />
      </section>
    </div>
  );
}
