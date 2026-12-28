import { useMemo } from "react";
import { Cpu, Loader2, Settings2 } from "lucide-react";
import type {
  AiConfig,
  AiProviderPreset,
  AnalyzeProcessesResult,
  CleanerMode,
  KillProcessesResult,
} from "../types/contract";

export interface CleanerViewProps {
  mode: CleanerMode;
  onChangeMode: (mode: CleanerMode) => void;
  providers: AiProviderPreset[];
  aiConfig: AiConfig;
  onOpenApiConfig: () => void;
  drawerOpen: boolean;
  analyzing: boolean;
  killing: boolean;
  analysis: AnalyzeProcessesResult | null;
  analysisError: string | null;
  selectedNames: Set<string>;
  onToggleSelect: (name: string) => void;
  onToggleSelectAll: () => void;
  onAnalyze: () => void;
  onKillSelected: () => Promise<KillProcessesResult | null>;
}

function formatMemoryMb(memoryMb: number): string {
  if (memoryMb >= 1024) {
    return `${(memoryMb / 1024).toFixed(1)} GB`;
  }
  return `${memoryMb.toFixed(1)} MB`;
}

export function CleanerView({
  mode,
  onChangeMode,
  providers,
  aiConfig,
  onOpenApiConfig,
  drawerOpen,
  analyzing,
  killing,
  analysis,
  analysisError,
  selectedNames,
  onToggleSelect,
  onToggleSelectAll,
  onAnalyze,
  onKillSelected,
}: CleanerViewProps) {
  const activePreset = useMemo(
    () =>
      providers.find((p) => p.id === (aiConfig.provider_id || "gemini")) ??
      providers[0] ?? {
        id: "gemini",
        name: "Google Gemini",
        short_name: "Gemini",
        badge: "FREE TIER",
        base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
        default_model: "",
        preset_models: [],
        key_url: "",
        requires_key: true,
      },
    [aiConfig.provider_id, providers]
  );

  const isKeyMissing =
    activePreset.requires_key && aiConfig.api_key.trim().length === 0;

  const handleModeSwitch = (nextMode: CleanerMode) => {
    onChangeMode(nextMode);
    if (nextMode === "ai" && isKeyMissing) {
      onOpenApiConfig();
    }
  };

  const recommendations = analysis?.recommendations ?? [];

  const selectedStats = useMemo(() => {
    let count = 0;
    let totalMb = 0;
    for (const item of recommendations) {
      if (selectedNames.has(item.name)) {
        count += 1;
        totalMb += item.memory_mb;
      }
    }
    return { count, totalMb };
  }, [recommendations, selectedNames]);

  const allSelected =
    recommendations.length > 0 && selectedStats.count === recommendations.length;

  return (
    <div
      className={
        drawerOpen
          ? "p-5 pb-16 space-y-4 max-w-[1440px] mx-auto"
          : "p-5 space-y-4 max-w-[1440px] mx-auto"
      }
    >
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-[20px] font-semibold text-on-surface leading-tight">
              AI Process Cleaner
            </h1>
            {mode === "ai" ? (
              <button
                type="button"
                onClick={onOpenApiConfig}
                className="h-6 px-3 rounded-full bg-surface-high hover:bg-surface-highest font-mono text-[11px] text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150"
              >
                <span
                  aria-hidden="true"
                  className={[
                    "w-2 h-2 rounded-full shrink-0",
                    isKeyMissing ? "bg-warn" : "bg-ok",
                  ].join(" ")}
                />
                <span>
                  {activePreset.short_name} ·{" "}
                  {aiConfig.model.trim() ||
                    activePreset.default_model ||
                    "Модель не выбрана"}
                </span>
              </button>
            ) : null}
            {analysis ? (
              <span className="h-6 px-2.5 rounded-full bg-secondary-container text-on-secondary-container font-mono tabular-nums text-[11px] inline-flex items-center">
                {analysis.recommendations.length} рекомендаций
              </span>
            ) : null}
          </div>
          <p className="text-[13px] text-on-surface-variant">
            Безопасная выгрузка фоновых процессов с защитой системного WhiteList
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            role="tablist"
            aria-label="Режим анализа процессов"
            className="h-9 p-1 rounded-full bg-surface-container inline-flex items-center gap-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "offline"}
              onClick={() => handleModeSwitch("offline")}
              disabled={analyzing || killing}
              className={[
                "h-7 px-3.5 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150",
                mode === "offline"
                  ? "bg-primary-container text-on-primary-container"
                  : "text-on-surface-variant hover:text-on-surface",
              ].join(" ")}
            >
              Offline
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "ai"}
              onClick={() => handleModeSwitch("ai")}
              disabled={analyzing || killing}
              className={[
                "h-7 px-3.5 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150",
                mode === "ai"
                  ? "bg-primary-container text-on-primary-container"
                  : "text-on-surface-variant hover:text-on-surface",
              ].join(" ")}
            >
              AI API
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenApiConfig}
            className="h-9 px-4 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150"
          >
            <Settings2
              size={14}
              strokeWidth={1.75}
              className="text-on-surface-variant"
            />
            <span>API</span>
          </button>

          <button
            type="button"
            onClick={onAnalyze}
            disabled={analyzing || killing}
            className="h-9 px-4 rounded-full bg-primary text-on-primary hover:opacity-90 text-[12px] font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-opacity duration-150 disabled:opacity-50"
          >
            {analyzing ? (
              <>
                <Loader2
                  size={14}
                  strokeWidth={1.75}
                  className="animate-spin shrink-0"
                />
                <span>Анализ...</span>
              </>
            ) : (
              <>
                <Cpu size={14} strokeWidth={1.75} className="shrink-0" />
                <span>Проанализировать процессы</span>
              </>
            )}
          </button>
        </div>
      </header>

      {mode === "ai" && isKeyMissing ? (
        <div className="bg-warn-container text-warn rounded-[16px] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[12px]">
          <span>
            Вставьте API-ключ для {activePreset.name} и запустите анализ
          </span>
          <button
            type="button"
            onClick={onOpenApiConfig}
            className="h-8 px-3.5 rounded-full bg-surface-container text-on-surface text-[11px] font-medium whitespace-nowrap shrink-0"
          >
            Настроить API
          </button>
        </div>
      ) : null}

      {analysisError ? (
        <div className="bg-error-container text-on-error-container rounded-[16px] px-4 py-3 flex items-start gap-2 text-[12px]">
          <span className="font-mono break-words">{analysisError}</span>
        </div>
      ) : null}

      {analysis ? (
        <div className="flex items-center justify-between gap-3 text-[12px] text-on-surface-variant px-1">
          <span className="font-mono">{analysis.summary_note}</span>
          <span className="font-mono text-[11px]">
            Системный WhiteList активен
          </span>
        </div>
      ) : null}

      <section className="bg-surface-container rounded-[24px] overflow-hidden">
        {!analysis ? (
          <div className="px-5 py-12 text-center space-y-2">
            <p className="text-[13px] text-on-surface">
              Нажмите «Проанализировать процессы», чтобы найти фоновые приложения
              и апдейтеры, которые можно безопасно выгрузить
            </p>
            <p className="font-mono text-[11px] text-on-surface-variant">
              Критичные процессы Windows, античиты (Vanguard, EAC, BattlEye,
              FACEIT) и ForceOpti защищены жёстким WhiteList
            </p>
          </div>
        ) : recommendations.length === 0 ? (
          <div className="px-5 py-12 text-center text-[13px] text-on-surface-variant">
            Лишних фоновых процессов (&gt;5 MB) по выбранному режиму не
            обнаружено
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-surface-low text-[11px] font-medium text-on-surface-variant">
                  <th className="w-12 px-5 py-3">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={onToggleSelectAll}
                      aria-label="Выбрать все процессы"
                      className="w-4 h-4 accent-primary rounded cursor-pointer"
                    />
                  </th>
                  <th className="px-3 py-3">Процесс</th>
                  <th className="px-3 py-3 text-right w-28">Память</th>
                  <th className="px-3 py-3 w-32">Категория</th>
                  <th className="px-5 py-3">Описание</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/40 text-[13px]">
                {recommendations.map((item) => {
                  const isChecked = selectedNames.has(item.name);
                  const isSafeKill = item.verdict === "safe_kill";
                  return (
                    <tr
                      key={item.name}
                      onClick={() => onToggleSelect(item.name)}
                      className="hover:bg-surface-high/50 cursor-pointer transition-colors duration-150"
                    >
                      <td
                        className="px-5 py-3.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => onToggleSelect(item.name)}
                          aria-label={item.name}
                          className="w-4 h-4 accent-primary rounded cursor-pointer"
                        />
                      </td>
                      <td className="px-3 py-3.5 font-mono text-[12px] text-on-surface whitespace-nowrap">
                        <span>{item.name}</span>
                        {item.count > 1 ? (
                          <span className="ml-1.5 text-on-surface-variant">
                            ({item.count})
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-3.5 font-mono tabular-nums text-[12px] text-on-surface text-right whitespace-nowrap">
                        {formatMemoryMb(item.memory_mb)}
                      </td>
                      <td className="px-3 py-3.5 whitespace-nowrap">
                        <span
                          className={[
                            "h-6 px-2.5 rounded-full font-mono text-[10px] font-medium inline-flex items-center",
                            isSafeKill
                              ? "bg-ok-container text-ok"
                              : "bg-warn-container text-warn",
                          ].join(" ")}
                        >
                          {isSafeKill ? "SAFE KILL" : "OPTIONAL"}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-[12px] text-on-surface-variant">
                        {item.reason_ru}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {recommendations.length > 0 ? (
        <footer className="bg-surface-container rounded-[24px] px-5 py-3.5 flex items-center justify-between gap-4">
          <div className="font-mono tabular-nums text-[12px] text-on-surface">
            Выбрано:{" "}
            <span className="text-primary font-semibold">
              {selectedStats.count}
            </span>
            <span className="text-on-surface-variant"> · </span>~
            {formatMemoryMb(selectedStats.totalMb)} RAM
          </div>

          <button
            type="button"
            disabled={selectedStats.count === 0 || killing || analyzing}
            onClick={() => void onKillSelected()}
            className="h-9 px-5 rounded-full bg-primary text-on-primary hover:opacity-90 text-[12px] font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-opacity duration-150 disabled:opacity-40"
          >
            {killing ? (
              <>
                <Loader2
                  size={14}
                  strokeWidth={1.75}
                  className="animate-spin shrink-0"
                />
                <span>Завершение...</span>
              </>
            ) : (
              <span>Завершить выбранные</span>
            )}
          </button>
        </footer>
      ) : null}
    </div>
  );
}
