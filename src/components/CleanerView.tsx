import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  Settings2,
} from "lucide-react";
import type {
  AiConfig,
  AiConnectionTestResult,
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
  onSaveAiConfig: (config: AiConfig) => Promise<boolean>;
  onTestConnection: (config: AiConfig) => Promise<AiConnectionTestResult>;
  onFetchModels: (config: AiConfig, onlyFree: boolean) => Promise<string[]>;
  onOpenExternalUrl: (url: string) => void;
  drawerOpen: boolean;
  analyzing: boolean;
  killing: boolean;
  analysis: AnalyzeProcessesResult | null;
  analysisError: string | null;
  selectedNames: Set<string>;
  onToggleSelect: (name: string) => void;
  onToggleSelectAll: () => void;
  onAnalyze: (draftConfig?: AiConfig) => void;
  onKillSelected: () => Promise<KillProcessesResult | null>;
}

const CUSTOM_MODEL_OPTION = "__custom__";

function sanitizeField(raw: string): string {
  let s = raw.replace(/[\r\n]/g, "").trim();
  while (
    s.length >= 2 &&
    ((s.startsWith('"') && s.endsWith('"')) ||
      (s.startsWith("'") && s.endsWith("'")))
  ) {
    s = s.slice(1, -1).trim();
  }
  return s;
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
  onSaveAiConfig,
  onTestConnection,
  onFetchModels,
  onOpenExternalUrl,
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
  const [configOpen, setConfigOpen] = useState(false);
  const [providerId, setProviderId] = useState(
    aiConfig.provider_id || "gemini"
  );
  const [baseUrl, setBaseUrl] = useState(aiConfig.base_url);
  const [apiKey, setApiKey] = useState(aiConfig.api_key);
  const [model, setModel] = useState(aiConfig.model);
  const [providerKeys, setProviderKeys] = useState<Record<string, string>>(
    aiConfig.provider_keys || {}
  );
  const [providerModels, setProviderModels] = useState<Record<string, string>>(
    aiConfig.provider_models || {}
  );
  const [showKey, setShowKey] = useState(false);
  const [onlyFree, setOnlyFree] = useState(true);
  const [fetchedModelsByProvider, setFetchedModelsByProvider] = useState<
    Record<string, string[]>
  >({});
  const [manualModelMode, setManualModelMode] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchModelsError, setFetchModelsError] = useState<string | null>(null);
  const [testingConnection, setTestingConnection] = useState(false);
  const [testResult, setTestResult] = useState<AiConnectionTestResult | null>(
    null
  );
  const [savingConfig, setSavingConfig] = useState(false);
  const [configSaved, setConfigSaved] = useState(false);
  const [needsKeyHint, setNeedsKeyHint] = useState(false);

  useEffect(() => {
    setProviderId(aiConfig.provider_id || "gemini");
    setBaseUrl(aiConfig.base_url);
    setApiKey(aiConfig.api_key);
    setModel(aiConfig.model);
    setProviderKeys(aiConfig.provider_keys || {});
    setProviderModels(aiConfig.provider_models || {});
  }, [aiConfig]);

  const activePreset = useMemo(
    () =>
      providers.find((p) => p.id === providerId) ??
      providers[0] ?? {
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
    [providerId, providers]
  );

  const availableModels = useMemo(() => {
    const combined = [
      ...(fetchedModelsByProvider[providerId] ?? []),
      ...activePreset.preset_models,
    ];
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const m of combined) {
      const trimmed = m.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        unique.push(trimmed);
      }
    }
    return unique;
  }, [activePreset.preset_models, fetchedModelsByProvider, providerId]);

  useEffect(() => {
    if (availableModels.length === 0) {
      setManualModelMode(true);
    } else if (model && !availableModels.includes(model)) {
      setManualModelMode(true);
    } else {
      setManualModelMode(false);
    }
  }, [availableModels, model, providerId]);

  const buildDraftConfig = (): AiConfig => {
    const cleanKey = sanitizeField(apiKey);
    const cleanBase = sanitizeField(baseUrl);
    const cleanModel = sanitizeField(model);
    return {
      provider_id: providerId,
      base_url: cleanBase,
      api_key: cleanKey,
      model: cleanModel,
      provider_keys: {
        ...providerKeys,
        [providerId]: cleanKey,
      },
      provider_models: {
        ...providerModels,
        [providerId]: cleanModel,
      },
    };
  };

  const handleSelectProvider = (preset: AiProviderPreset) => {
    const cleanKey = sanitizeField(apiKey);
    const cleanModel = sanitizeField(model);
    const nextKeys = {
      ...providerKeys,
      [providerId]: cleanKey,
    };
    const nextModels = {
      ...providerModels,
      [providerId]: cleanModel,
    };

    const targetKey = nextKeys[preset.id] ?? "";
    const targetModel =
      sanitizeField(nextModels[preset.id] ?? "") || preset.default_model;

    setProviderKeys(nextKeys);
    setProviderModels(nextModels);
    setProviderId(preset.id);
    setBaseUrl(preset.base_url);
    setApiKey(targetKey);
    setModel(targetModel);
    setTestResult(null);
    setFetchModelsError(null);
    setNeedsKeyHint(preset.requires_key && targetKey.trim().length === 0);
  };

  const handleModeSwitch = (nextMode: CleanerMode) => {
    onChangeMode(nextMode);
    if (
      nextMode === "ai" &&
      activePreset.requires_key &&
      apiKey.trim().length === 0
    ) {
      setConfigOpen(true);
      setNeedsKeyHint(true);
    } else {
      setNeedsKeyHint(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingConfig) return;
    setSavingConfig(true);
    setConfigSaved(false);
    try {
      const ok = await onSaveAiConfig(buildDraftConfig());
      if (ok) {
        setNeedsKeyHint(false);
        setConfigSaved(true);
        window.setTimeout(() => setConfigSaved(false), 2000);
      }
    } finally {
      setSavingConfig(false);
    }
  };

  const handleTest = async () => {
    if (testingConnection) return;
    setTestingConnection(true);
    setTestResult(null);
    try {
      const res = await onTestConnection(buildDraftConfig());
      setTestResult(res);
    } finally {
      setTestingConnection(false);
    }
  };

  const handleFetchModels = async () => {
    if (fetchingModels) return;
    setFetchingModels(true);
    setFetchModelsError(null);
    try {
      const models = await onFetchModels(
        buildDraftConfig(),
        providerId === "openrouter" ? onlyFree : false
      );
      setFetchedModelsByProvider((prev) => ({
        ...prev,
        [providerId]: models,
      }));
      if (models.length > 0 && !models.includes(model)) {
        setModel(models[0]);
        setManualModelMode(false);
      }
    } catch (error) {
      setFetchModelsError(
        error instanceof Error ? error.message : String(error)
      );
    } finally {
      setFetchingModels(false);
    }
  };

  const handleAnalyzeClick = () => {
    if (mode === "ai") {
      onAnalyze(buildDraftConfig());
    } else {
      onAnalyze();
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

  const isKeyMissing = activePreset.requires_key && apiKey.trim().length === 0;

  return (
    <div
      className={
        drawerOpen
          ? "p-6 pb-16 space-y-4 max-w-[1440px]"
          : "p-6 space-y-4 max-w-[1440px]"
      }
    >
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-[22px] font-medium text-[#EDEDED] tracking-[-0.02em] leading-tight">
              AI Process Cleaner
            </h1>
            {mode === "ai" ? (
              <span className="h-5 px-2 rounded-[4px] border border-[#222226] bg-[#111113] font-mono text-[11px] text-[#EDEDED] inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{
                    backgroundColor: isKeyMissing ? "#F59E0B" : "#4CC38A",
                  }}
                />
                <span>
                  {activePreset.short_name} ·{" "}
                  {model.trim() ||
                    activePreset.default_model ||
                    "Модель не выбрана"}
                </span>
              </span>
            ) : null}
            {analysis ? (
              <span className="font-mono tabular-nums text-[12px] text-[#A1A1AA]">
                {analysis.recommendations.length} рекомендаций
              </span>
            ) : null}
          </div>
          <p className="text-[13px] text-[#A1A1AA]">
            Безопасная выгрузка фоновых процессов с защитой системного WhiteList
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Режим анализа процессов"
            className="h-8 p-0.5 rounded-[6px] border border-[#222226] bg-[#111113] inline-flex items-center gap-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "offline"}
              onClick={() => handleModeSwitch("offline")}
              disabled={analyzing || killing}
              className={[
                "h-7 px-3 rounded-[4px] font-mono text-[12px] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
                mode === "offline"
                  ? "bg-[#18181B] text-[#EDEDED] border border-[#303036]"
                  : "text-[#A1A1AA] hover:text-[#EDEDED] border border-transparent",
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
                "h-7 px-3 rounded-[4px] font-mono text-[12px] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
                mode === "ai"
                  ? "bg-[#18181B] text-[#EDEDED] border border-[#303036]"
                  : "text-[#A1A1AA] hover:text-[#EDEDED] border border-transparent",
              ].join(" ")}
            >
              AI API
            </button>
          </div>

          <button
            type="button"
            onClick={() => setConfigOpen((prev) => !prev)}
            aria-expanded={configOpen}
            className={[
              "h-8 px-3 rounded-[6px] border font-mono text-[12px] inline-flex items-center gap-2 transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98]",
              configOpen
                ? "border-[#B8FF00]/60 bg-[#18181B] text-[#B8FF00]"
                : "border-[#222226] bg-[#111113] hover:bg-[#18181B] hover:border-[#303036] text-[#A1A1AA] hover:text-[#EDEDED]",
            ].join(" ")}
          >
            <Settings2 size={14} strokeWidth={1.5} />
            <span>API Config</span>
          </button>

          <button
            type="button"
            onClick={handleAnalyzeClick}
            disabled={analyzing || killing}
            className="h-8 px-3.5 rounded-[6px] bg-[#B8FF00] text-[#09090B] hover:bg-[#c8ff33] text-[12px] font-medium inline-flex items-center gap-2 transition-[background-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-50"
          >
            {analyzing ? (
              <>
                <Loader2
                  size={14}
                  strokeWidth={1.5}
                  className="animate-spin shrink-0"
                />
                <span>Анализ...</span>
              </>
            ) : (
              <>
                <Cpu size={14} strokeWidth={1.5} className="shrink-0" />
                <span>Проанализировать процессы</span>
              </>
            )}
          </button>
        </div>
      </header>

      {configOpen ? (
        <form
          onSubmit={(e) => void handleSaveConfig(e)}
          className="bg-[#111113] border border-[#222226] rounded-[8px] p-4 space-y-4"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[13px] font-medium text-[#EDEDED]">
              Провайдер и модель для AI API
            </h2>
            <span className="font-mono text-[11px] text-[#71717A]">
              Ключи сохраняются отдельно для каждого провайдера и не попадают в
              Live Log
            </span>
          </div>

          <div className="grid grid-cols-4 gap-2">
            {providers.map((preset) => {
              const isSelected = preset.id === providerId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectProvider(preset)}
                  className={[
                    "rounded-[6px] border p-3 text-left flex flex-col gap-1.5 transition-[background-color,border-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
                    isSelected
                      ? "border-[#B8FF00] bg-[#18181B]"
                      : "border-[#222226] bg-[#09090B] hover:border-[#303036] hover:bg-[#141417]",
                  ].join(" ")}
                >
                  <span className="text-[13px] font-medium text-[#EDEDED] truncate">
                    {preset.name}
                  </span>
                  <span className="font-mono text-[11px] text-[#A1A1AA]">
                    {preset.badge}
                  </span>
                </button>
              );
            })}
          </div>

          {needsKeyHint && isKeyMissing ? (
            <div className="border border-[#222226] bg-[#09090B] rounded-[6px] px-3 py-2 flex items-center gap-2 text-[12px] text-[#F59E0B]">
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] shrink-0"
              />
              <span>
                Вставьте API-ключ для {activePreset.name} и запустите анализ
              </span>
            </div>
          ) : null}

          <div className="grid grid-cols-12 gap-3 items-start">
            <div className="col-span-6 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="ai-api-key"
                  className="font-mono text-[11px] text-[#A1A1AA]"
                >
                  {activePreset.requires_key
                    ? "API Key"
                    : "API Key (необязательно для локальных моделей)"}
                </label>
                {activePreset.key_url ? (
                  <button
                    type="button"
                    onClick={() => onOpenExternalUrl(activePreset.key_url)}
                    className="font-mono text-[11px] text-[#B8FF00] hover:underline inline-flex items-center gap-1"
                  >
                    <span>Получить ключ</span>
                    <ExternalLink size={12} strokeWidth={1.5} />
                  </button>
                ) : null}
              </div>

              <div className="relative flex items-center">
                <input
                  id="ai-api-key"
                  type={showKey ? "text" : "password"}
                  value={apiKey}
                  onChange={(e) => {
                    setApiKey(sanitizeField(e.target.value));
                    setNeedsKeyHint(false);
                    setTestResult(null);
                  }}
                  placeholder={
                    activePreset.requires_key ? "Вставьте API-ключ" : "Опционально"
                  }
                  autoComplete="off"
                  className="h-8 w-full rounded-[6px] border border-[#222226] bg-[#09090B] pl-3 pr-9 font-mono text-[12px] text-[#EDEDED] placeholder:text-[#71717A] focus:border-[#B8FF00] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  aria-label={showKey ? "Скрыть ключ" : "Показать ключ"}
                  className="absolute right-2 text-[#71717A] hover:text-[#EDEDED] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
                >
                  {showKey ? (
                    <EyeOff size={14} strokeWidth={1.5} />
                  ) : (
                    <Eye size={14} strokeWidth={1.5} />
                  )}
                </button>
              </div>
            </div>

            <div className="col-span-6 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="ai-model-select"
                  className="font-mono text-[11px] text-[#A1A1AA]"
                >
                  Модель
                </label>

                <div className="flex items-center gap-3">
                  {providerId === "openrouter" ? (
                    <label className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#A1A1AA] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={onlyFree}
                        onChange={(e) => setOnlyFree(e.target.checked)}
                        className="w-3.5 h-3.5 accent-[#B8FF00] rounded-[3px]"
                      />
                      <span>Только :free</span>
                    </label>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => void handleFetchModels()}
                    disabled={fetchingModels}
                    className="font-mono text-[11px] text-[#A1A1AA] hover:text-[#EDEDED] inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <RefreshCw
                      size={12}
                      strokeWidth={1.5}
                      className={fetchingModels ? "animate-spin text-[#B8FF00]" : ""}
                    />
                    <span>Загрузить модели</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {availableModels.length > 0 ? (
                  <select
                    id="ai-model-select"
                    value={
                      manualModelMode ? CUSTOM_MODEL_OPTION : model
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === CUSTOM_MODEL_OPTION) {
                        setManualModelMode(true);
                      } else {
                        setManualModelMode(false);
                        setModel(val);
                      }
                      setTestResult(null);
                    }}
                    className="h-8 w-full rounded-[6px] border border-[#222226] bg-[#09090B] px-3 font-mono text-[12px] text-[#EDEDED] focus:border-[#B8FF00] focus:outline-none"
                  >
                    {availableModels.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                    <option value={CUSTOM_MODEL_OPTION}>
                      Ввести свой ID модели...
                    </option>
                  </select>
                ) : null}

                {manualModelMode || availableModels.length === 0 ? (
                  <input
                    id={
                      availableModels.length === 0
                        ? "ai-model-select"
                        : "ai-model-manual"
                    }
                    type="text"
                    value={model}
                    onChange={(e) => {
                      setModel(sanitizeField(e.target.value));
                      setTestResult(null);
                    }}
                    placeholder={activePreset.default_model || "model-id"}
                    className="h-8 w-full rounded-[6px] border border-[#222226] bg-[#09090B] px-3 font-mono text-[12px] text-[#EDEDED] placeholder:text-[#71717A] focus:border-[#B8FF00] focus:outline-none"
                  />
                ) : null}
              </div>

              {fetchModelsError ? (
                <p className="font-mono text-[11px] text-[#E5484D] break-words">
                  {fetchModelsError}
                </p>
              ) : null}
            </div>
          </div>

          {providerId === "custom" ? (
            <div className="space-y-1">
              <label
                htmlFor="ai-base-url"
                className="block font-mono text-[11px] text-[#A1A1AA]"
              >
                Base URL
              </label>
              <input
                id="ai-base-url"
                type="text"
                value={baseUrl}
                onChange={(e) => {
                  setBaseUrl(sanitizeField(e.target.value));
                  setTestResult(null);
                }}
                placeholder="http://localhost:11434/v1"
                className="h-8 w-full rounded-[6px] border border-[#222226] bg-[#09090B] px-3 font-mono text-[12px] text-[#EDEDED] placeholder:text-[#71717A] focus:border-[#B8FF00] focus:outline-none"
              />
            </div>
          ) : (
            <div className="font-mono text-[11px] text-[#71717A] truncate">
              Endpoint: {baseUrl}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-[#222226]">
            <div className="min-w-0 flex-1">
              {testResult ? (
                <div className="inline-flex items-center gap-2 font-mono text-[12px]">
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{
                      backgroundColor: testResult.ok ? "#4CC38A" : "#E5484D",
                    }}
                  />
                  <span
                    className="break-words"
                    style={{
                      color: testResult.ok ? "#4CC38A" : "#E5484D",
                    }}
                  >
                    {testResult.ok
                      ? `OK · ${testResult.latency_ms} ms`
                      : testResult.message}
                  </span>
                </div>
              ) : null}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {configSaved ? (
                <span className="inline-flex items-center gap-1.5 font-mono text-[12px] text-[#4CC38A] mr-1">
                  <Check size={14} strokeWidth={1.5} />
                  Сохранено
                </span>
              ) : null}

              <button
                type="button"
                onClick={() => void handleTest()}
                disabled={testingConnection || savingConfig}
                className="h-8 px-3 rounded-[6px] border border-[#303036] bg-[#18181B] hover:bg-[#222226] text-[12px] font-medium text-[#EDEDED] inline-flex items-center gap-1.5 transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-50"
              >
                {testingConnection ? (
                  <>
                    <Loader2
                      size={14}
                      strokeWidth={1.5}
                      className="animate-spin text-[#B8FF00]"
                    />
                    <span>Проверка...</span>
                  </>
                ) : (
                  <span>Проверить подключение</span>
                )}
              </button>

              <button
                type="submit"
                disabled={savingConfig || testingConnection}
                className="h-8 px-3 rounded-[6px] bg-[#B8FF00] text-[#09090B] hover:bg-[#c8ff33] text-[12px] font-medium transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-50"
              >
                {savingConfig ? "Сохранение..." : "Сохранить"}
              </button>
            </div>
          </div>
        </form>
      ) : null}

      {analysisError ? (
        <div className="border border-[#222226] bg-[#111113] rounded-[6px] px-3 py-2.5 flex items-start gap-2 text-[12px] text-[#E5484D]">
          <span
            aria-hidden="true"
            className="w-1.5 h-1.5 rounded-full bg-[#E5484D] shrink-0 mt-[5px]"
          />
          <span className="font-mono break-words">{analysisError}</span>
        </div>
      ) : null}

      {analysis ? (
        <div className="flex items-center justify-between gap-3 text-[12px] text-[#A1A1AA]">
          <span className="font-mono">{analysis.summary_note}</span>
          <span className="font-mono text-[11px] text-[#71717A]">
            Системный WhiteList активен
          </span>
        </div>
      ) : null}

      <section className="fo-surface fo-card bg-[#111113] border border-[#222226] rounded-[8px] overflow-hidden">
        {!analysis ? (
          <div className="px-4 py-10 text-center space-y-2">
            <p className="text-[13px] text-[#A1A1AA]">
              Нажмите «Проанализировать процессы», чтобы найти фоновые приложения
              и апдейтеры, которые можно безопасно выгрузить
            </p>
            <p className="font-mono text-[11px] text-[#71717A]">
              Критичные процессы Windows, античиты (Vanguard, EAC, BattlEye,
              FACEIT) и ForceOpti защищены жёстким WhiteList
            </p>
          </div>
        ) : recommendations.length === 0 ? (
          <div className="px-4 py-10 text-center text-[13px] text-[#71717A]">
            Лишних фоновых процессов (&gt;5 MB) по выбранному режиму не
            обнаружено
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#222226] bg-[#09090B] text-[12px] text-[#71717A]">
                  <th className="w-10 px-4 py-2.5">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={onToggleSelectAll}
                      aria-label="Выбрать все процессы"
                      className="w-4 h-4 accent-[#B8FF00] rounded-[4px] cursor-pointer"
                    />
                  </th>
                  <th className="px-3 py-2.5 font-medium">Процесс</th>
                  <th className="px-3 py-2.5 font-medium text-right w-28">
                    Память
                  </th>
                  <th className="px-3 py-2.5 font-medium w-32">Категория</th>
                  <th className="px-4 py-2.5 font-medium">Описание</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222226] text-[13px]">
                {recommendations.map((item) => {
                  const isChecked = selectedNames.has(item.name);
                  const isSafeKill = item.verdict === "safe_kill";
                  return (
                    <tr
                      key={item.name}
                      onClick={() => onToggleSelect(item.name)}
                      className="hover:bg-[#18181B]/50 cursor-pointer transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
                    >
                      <td
                        className="px-4 py-3"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => onToggleSelect(item.name)}
                          aria-label={item.name}
                          className="w-4 h-4 accent-[#B8FF00] rounded-[4px] cursor-pointer"
                        />
                      </td>
                      <td className="px-3 py-3 font-mono text-[12px] text-[#EDEDED] whitespace-nowrap">
                        <span>{item.name}</span>
                        {item.count > 1 ? (
                          <span className="ml-1.5 text-[#71717A]">
                            ({item.count})
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-3 font-mono tabular-nums text-[12px] text-[#EDEDED] text-right whitespace-nowrap">
                        {formatMemoryMb(item.memory_mb)}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className="h-5 px-2 rounded-[4px] border border-[#222226] bg-[#09090B] font-mono text-[11px] tracking-[0.02em] inline-flex items-center gap-1.5"
                          style={{
                            color: isSafeKill ? "#EDEDED" : "#F59E0B",
                          }}
                        >
                          <span
                            aria-hidden="true"
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{
                              backgroundColor: isSafeKill
                                ? "#4CC38A"
                                : "#F59E0B",
                            }}
                          />
                          {isSafeKill ? "SAFE KILL" : "OPTIONAL"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-[12px] text-[#A1A1AA]">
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
        <footer className="fo-surface fo-card bg-[#111113] border border-[#222226] rounded-[8px] px-4 py-3 flex items-center justify-between gap-4">
          <div className="font-mono tabular-nums text-[12px] text-[#EDEDED]">
            Выбрано:{" "}
            <span className="text-[#B8FF00]">{selectedStats.count}</span>
            <span className="text-[#71717A]"> · </span>~
            {formatMemoryMb(selectedStats.totalMb)} RAM
          </div>

          <button
            type="button"
            disabled={selectedStats.count === 0 || killing || analyzing}
            onClick={() => void onKillSelected()}
            className="h-8 px-4 rounded-[6px] bg-[#B8FF00] text-[#09090B] hover:bg-[#c8ff33] text-[12px] font-medium inline-flex items-center gap-2 transition-[background-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-40"
          >
            {killing ? (
              <>
                <Loader2
                  size={14}
                  strokeWidth={1.5}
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
