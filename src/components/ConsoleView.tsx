import { ChevronDown, Trash2 } from "lucide-react";
import type { ConsoleLogEntry } from "../types/contract";

export interface ConsoleViewProps {
  logs: ConsoleLogEntry[];
  onClear: () => void;
  onCloseDrawer: () => void;
}

export function ConsoleView({
  logs,
  onClear,
  onCloseDrawer,
}: ConsoleViewProps) {
  const lastLog = logs.length > 0 ? logs[0] : null;

  return (
    <section
      aria-label="Live Log"
      className="fo-surface-bar h-[220px] shrink-0 bg-surface-low rounded-t-[20px] flex flex-col overflow-hidden"
    >
      <div className="h-10 shrink-0 px-5 flex items-center justify-between gap-3">
        <div className="inline-flex items-center gap-2.5 min-w-0">
          <span className="text-[12px] font-semibold text-on-surface shrink-0">
            Live Log
          </span>
          <span className="px-2 py-0.5 rounded-full bg-surface-high tabular-nums text-[11px] text-on-surface-variant shrink-0">
            {logs.length}
          </span>
          {lastLog ? (
            <span className="text-[12px] text-on-surface-variant truncate">
              {lastLog.action}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onClear}
            disabled={logs.length === 0}
            className="h-7 px-3 rounded-full bg-surface-high hover:bg-surface-highest text-[11px] font-medium text-on-surface-variant hover:text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-40"
          >
            <Trash2 size={12} strokeWidth={1.75} />
            <span>Очистить</span>
          </button>
          <button
            type="button"
            onClick={onCloseDrawer}
            aria-label="Скрыть Live Log"
            className="w-7 h-7 rounded-full flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-high transition-colors duration-150"
          >
            <ChevronDown size={15} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-2">
        {logs.length === 0 ? (
          <div className="px-4 py-8 text-[12px] text-on-surface-variant">
            Журнал команд пуст. Примените твик или создайте точку восстановления
            для просмотра вывода.
          </div>
        ) : (
          <div className="bg-surface-container rounded-[16px] divide-y divide-outline-variant/40 overflow-hidden">
            {logs.map((entry) => {
              const hasStdout = entry.result.stdout.trim().length > 0;
              const hasStderr = entry.result.stderr.trim().length > 0;
              const hasCommand = entry.result.executed_cmd.trim().length > 0;
              const level = entry.level ?? (entry.result.success ? "ok" : "err");

              return (
                <div
                  key={entry.id}
                  className="px-4 py-2.5 font-mono text-[12px] space-y-1.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="tabular-nums text-on-surface-variant">
                      {entry.timestamp}
                    </span>
                    <span
                      className={[
                        "px-2 py-0.5 rounded-full text-[10px] font-medium",
                        level === "ok"
                          ? "bg-ok-container text-ok"
                          : level === "warn"
                            ? "bg-warn-container text-warn"
                            : "bg-error-container text-on-error-container",
                      ].join(" ")}
                    >
                      {level === "ok" ? "OK" : level === "warn" ? "WARN" : "ERR"}
                    </span>
                    <span className="font-sans text-[12px] font-medium text-on-surface">
                      {entry.action}
                    </span>
                    <span className="tabular-nums text-on-surface-variant ml-auto">
                      {Math.round(entry.duration_ms)} ms
                    </span>
                  </div>

                  {hasCommand ? (
                    <div className="text-on-surface-variant break-words whitespace-pre-wrap select-text">
                      {`$ ${entry.result.executed_cmd}`}
                    </div>
                  ) : null}

                  {hasStdout ? (
                    <div className="text-on-surface whitespace-pre-wrap break-words pl-3 border-l-2 border-outline-variant select-text">
                      {entry.result.stdout}
                    </div>
                  ) : null}

                  {hasStderr ? (
                    <div
                      className={[
                        "whitespace-pre-wrap break-words pl-3 border-l-2 select-text",
                        level === "warn"
                          ? "text-warn border-warn/50"
                          : "text-error border-error/50",
                      ].join(" ")}
                    >
                      {entry.result.stderr}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
