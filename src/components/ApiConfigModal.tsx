import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  X,
} from "lucide-react";
import {
  filterProviderModels,
  normalizeModelId,
} from "../lib/modelFilter";
import type {
  AiConfig,
  AiConnectionTestResult,
  AiProviderPreset,
} from "../types/contract";

export interface ApiConfigModalProps {
  open: boolean;
  onClose: () => void;
  providers: AiProviderPreset[];
  aiConfig: AiConfig;
  onSaveAiConfig: (config: AiConfig) => Promise<boolean>;
  onTestConnection: (config: AiConfig) => Promise<AiConnectionTestResult>;
  onFetchModels: (config: AiConfig, onlyFree: boolean) => Promise<string[]>;
  onOpenExternalUrl: (url: string) => void;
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

function parseConnectionError(raw: string): {
  summary: string;
  details: string | null;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { summary: "Ошибка проверки подключения", details: null };
  }

  const urlIndex = trimmed.indexOf("URL:");
  if (urlIndex > 0) {
    const head = trimmed
      .slice(0, urlIndex)
      .trim()
      .replace(/[\s.]+$/, "");
    const tail = trimmed.slice(urlIndex).trim();
    return {
      summary: head || "Ошибка ответа AI-провайдера",
      details: tail || null,
    };
  }

  if (urlIndex === 0) {
    let summary = "Не удалось выполнить запрос к AI-провайдеру";
    if (trimmed.includes("timeout=true")) {
      summary = "Превышен таймаут ожидания ответа от AI-провайдера";
    } else if (trimmed.includes("connect=true")) {
      summary = "Не удалось установить соединение с сервером AI-провайдера";
    } else {
      const httpMatch = trimmed.match(/\bHTTP\s+(\d{3})\b/i);
      if (httpMatch) {
        summary = `Ошибка ответа AI-провайдера (HTTP ${httpMatch[1]})`;
      }
    }
    return { summary, details: trimmed };
  }

  if (trimmed.includes("\n")) {
    const lines = trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length > 1) {
      return {
        summary: lines[0],
        details: lines.slice(1).join("\n"),
      };
    }
  }

  const pipeIdx = trimmed.indexOf(" | ");
  const bodyIdx = trimmed.toLowerCase().indexOf("body:");
  const splitIdx =
    pipeIdx > 0 && bodyIdx > 0
      ? Math.min(pipeIdx, bodyIdx)
      : pipeIdx > 0
        ? pipeIdx
        : bodyIdx > 0
          ? bodyIdx
          : -1;

  if (splitIdx > 0) {
    const head = trimmed.slice(0, splitIdx).trim();
    const tail = trimmed
      .slice(splitIdx)
      .replace(/^\s*\|\s*/, "")
      .trim();
    if (head && tail) {
      return { summary: head, details: tail };
    }
  }

  return { summary: trimmed, details: null };
}

export function ApiConfigModal({
  open,
  onClose,
  providers,
  aiConfig,
  onSaveAiConfig,
  onTestConnection,
  onFetchModels,
  onOpenExternalUrl,
}: ApiConfigModalProps) {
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
  const [showAllModels, setShowAllModels] = useState(false);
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
  const [showTestDetails, setShowTestDetails] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configSaved, setConfigSaved] = useState(false);

  const savingConfigRef = useRef(false);
  const testingConnectionRef = useRef(false);
  const fetchingModelsRef = useRef(false);
  const savedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
        savedTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open && savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current);
      savedTimerRef.current = null;
    }
  }, [open]);

  const resetTestStatus = () => {
    setTestResult(null);
    setShowTestDetails(false);
  };

  useEffect(() => {
    if (!open) return;
    setProviderId(aiConfig.provider_id || "gemini");
    setBaseUrl(aiConfig.base_url);
    setApiKey(aiConfig.api_key);
    setModel(normalizeModelId(aiConfig.model));
    setProviderKeys(aiConfig.provider_keys || {});
    setProviderModels(aiConfig.provider_models || {});
    setShowAllModels(false);
    setTestResult(null);
    setShowTestDetails(false);
    setFetchModelsError(null);
    setConfigSaved(false);
  }, [aiConfig, open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, open]);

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

  const rawCombinedModels = useMemo(
    () => [
      ...(fetchedModelsByProvider[providerId] ?? []),
      ...activePreset.preset_models,
    ],
    [activePreset.preset_models, fetchedModelsByProvider, providerId]
  );

  const filterResult = useMemo(
    () =>
      filterProviderModels({
        providerId,
        rawModels: rawCombinedModels,
        showAll: showAllModels,
        currentModel: model,
      }),
    [model, providerId, rawCombinedModels, showAllModels]
  );

  const selectableModels = useMemo(
    () =>
      filterResult.hiddenCurrentModel
        ? [filterResult.hiddenCurrentModel, ...filterResult.models]
        : filterResult.models,
    [filterResult.hiddenCurrentModel, filterResult.models]
  );

  useEffect(() => {
    if (selectableModels.length === 0) {
      setManualModelMode(true);
    } else if (model && !selectableModels.includes(model)) {
      setManualModelMode(true);
    } else {
      setManualModelMode(false);
    }
  }, [model, providerId, selectableModels]);

  if (!open) return null;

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
    setModel(normalizeModelId(targetModel));
    setShowAllModels(false);
    resetTestStatus();
    setFetchModelsError(null);
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingConfigRef.current) return;
    savingConfigRef.current = true;
    setSavingConfig(true);
    setConfigSaved(false);
    try {
      const ok = await onSaveAiConfig(buildDraftConfig());
      if (ok) {
        setConfigSaved(true);
        if (savedTimerRef.current !== null) {
          window.clearTimeout(savedTimerRef.current);
        }
        savedTimerRef.current = window.setTimeout(() => {
          setConfigSaved(false);
          savedTimerRef.current = null;
        }, 2000);
      }
    } finally {
      savingConfigRef.current = false;
      setSavingConfig(false);
    }
  };

  const handleTest = async () => {
    if (testingConnectionRef.current) return;
    testingConnectionRef.current = true;
    setTestingConnection(true);
    resetTestStatus();
    try {
      const res = await onTestConnection(buildDraftConfig());
      setTestResult(res);
    } finally {
      testingConnectionRef.current = false;
      setTestingConnection(false);
    }
  };

  const handleFetchModels = async () => {
    if (fetchingModelsRef.current) return;
    fetchingModelsRef.current = true;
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
      if (!model.trim()) {
        const preview = filterProviderModels({
          providerId,
          rawModels: models,
          showAll: showAllModels,
          currentModel: "",
        });
        if (preview.models.length > 0) {
          setModel(preview.models[0]);
          setManualModelMode(false);
        }
      }
    } catch (error) {
      setFetchModelsError(
        error instanceof Error ? error.message : String(error)
      );
    } finally {
      fetchingModelsRef.current = false;
      setFetchingModels(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="api-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="fo-surface w-full max-w-[740px] max-h-[90vh] flex flex-col bg-surface-container rounded-[28px] overflow-hidden"
      >
        <div className="px-6 pt-5 pb-3 flex items-center justify-between gap-3 shrink-0">
          <div>
            <h2
              id="api-modal-title"
              className="text-[18px] font-semibold tracking-[-0.015em] text-on-surface"
            >
              Настройки AI-провайдера
            </h2>
            <p className="text-[12px] text-on-surface-variant mt-0.5">
              Ключи сохраняются отдельно для каждого провайдера и не попадают в
              Live Log
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть настройки API"
            className="w-9 h-9 rounded-full bg-surface-high hover:bg-surface-highest flex items-center justify-center text-on-surface-variant hover:text-on-surface transition-colors duration-150"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        <form
          onSubmit={(e) => void handleSaveConfig(e)}
          className="px-6 pb-6 pt-2 space-y-4 overflow-y-auto min-h-0"
        >
          <div className="grid grid-cols-4 gap-2.5">
            {providers.map((preset) => {
              const isSelected = preset.id === providerId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectProvider(preset)}
                  className={[
                    "rounded-[20px] p-3.5 text-left flex flex-col gap-1.5 transition-colors duration-150",
                    isSelected
                      ? "bg-primary-container text-on-primary-container"
                      : "bg-surface-high/70 hover:bg-surface-high text-on-surface",
                  ].join(" ")}
                >
                  <span className="text-[13px] font-semibold truncate">
                    {preset.name}
                  </span>
                  <span
                    className={[
                      "text-[11px] font-medium",
                      isSelected
                        ? "text-on-primary-container/80"
                        : "text-on-surface-variant",
                    ].join(" ")}
                  >
                    {preset.badge}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-12 gap-3.5 items-start">
            <div className="col-span-6 space-y-1.5">
              <div className="flex items-center justify-between gap-2 px-1">
                <label
                  htmlFor="modal-ai-api-key"
                  className="text-[12px] font-medium text-on-surface-variant"
                >
                  {activePreset.requires_key
                    ? "API Key"
                    : "API Key (опционально для локальных)"}
                </label>
                {activePreset.key_url ? (
                  <button
                    type="button"
                    onClick={() => onOpenExternalUrl(activePreset.key_url)}
                    className="text-[12px] font-medium text-primary hover:underline inline-flex items-center gap-1"
                  >
                    <span>Получить ключ</span>
                    <ExternalLink size={12} strokeWidth={1.75} />
                  </button>
                ) : null}
              </div>

              <div className="relative flex items-center">
                <input
                  id="modal-ai-api-key"
                  type={showKey ? "text" : "password"}
                  value={apiKey}
                  onChange={(e) => {
                    setApiKey(sanitizeField(e.target.value));
                    resetTestStatus();
                  }}
                  placeholder={
                    activePreset.requires_key ? "Вставьте API-ключ" : "Опционально"
                  }
                  autoComplete="off"
                  className="h-10 w-full rounded-[14px] bg-surface-high pl-3.5 pr-10 font-mono text-[12px] text-on-surface placeholder:text-on-surface-variant focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  aria-label={showKey ? "Скрыть ключ" : "Показать ключ"}
                  className="absolute right-3 text-on-surface-variant hover:text-on-surface"
                >
                  {showKey ? (
                    <EyeOff size={15} strokeWidth={1.75} />
                  ) : (
                    <Eye size={15} strokeWidth={1.75} />
                  )}
                </button>
              </div>
            </div>

            <div className="col-span-6 space-y-1.5">
              <div className="flex items-center justify-between gap-2 px-1">
                <label
                  htmlFor="modal-ai-model-select"
                  className="text-[12px] font-medium text-on-surface-variant"
                >
                  Модель
                </label>

                <div className="flex items-center gap-3">
                  {providerId === "openrouter" ? (
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-on-surface-variant cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={onlyFree}
                        onChange={(e) => setOnlyFree(e.target.checked)}
                        className="w-3.5 h-3.5 accent-primary rounded"
                      />
                      <span>Только :free</span>
                    </label>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => void handleFetchModels()}
                    disabled={fetchingModels}
                    className="text-[12px] font-medium text-primary hover:underline inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <RefreshCw
                      size={12}
                      strokeWidth={1.75}
                      className={fetchingModels ? "animate-spin" : ""}
                    />
                    <span>Загрузить модели</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {selectableModels.length > 0 ? (
                  <select
                    id="modal-ai-model-select"
                    value={manualModelMode ? CUSTOM_MODEL_OPTION : model}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === CUSTOM_MODEL_OPTION) {
                        setManualModelMode(true);
                      } else {
                        setManualModelMode(false);
                        setModel(val);
                      }
                      resetTestStatus();
                    }}
                    className="h-10 w-full rounded-[14px] bg-surface-high px-3.5 font-mono text-[12px] text-on-surface focus:outline-none"
                  >
                    {filterResult.hiddenCurrentModel ? (
                      <option value={filterResult.hiddenCurrentModel}>
                        {filterResult.hiddenCurrentModel} (скрыта фильтром)
                      </option>
                    ) : null}
                    {filterResult.models.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                    <option value={CUSTOM_MODEL_OPTION}>
                      Ввести свой ID модели...
                    </option>
                  </select>
                ) : null}

                {manualModelMode || selectableModels.length === 0 ? (
                  <input
                    id={
                      selectableModels.length === 0
                        ? "modal-ai-model-select"
                        : "modal-ai-model-manual"
                    }
                    type="text"
                    value={model}
                    onChange={(e) => {
                      setModel(sanitizeField(e.target.value));
                      resetTestStatus();
                    }}
                    placeholder={activePreset.default_model || "model-id"}
                    className="h-10 w-full rounded-[14px] bg-surface-high px-3.5 font-mono text-[12px] text-on-surface placeholder:text-on-surface-variant focus:outline-none"
                  />
                ) : null}

                {filterResult.allModels.length > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-on-surface-variant cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={showAllModels}
                        onChange={(e) => setShowAllModels(e.target.checked)}
                        className="w-3.5 h-3.5 accent-primary rounded"
                      />
                      <span>
                        Показать все
                        {!showAllModels && filterResult.hiddenCount > 0
                          ? ` (+${filterResult.hiddenCount})`
                          : ""}
                      </span>
                    </label>
                  </div>
                ) : null}

                {filterResult.hiddenCurrentModel ? (
                  <p className="text-[11px] text-warn px-1">
                    Текущая модель скрыта фильтром — выберите рекомендуемую из
                    списка
                  </p>
                ) : null}

                {filterResult.fellBackToAll ? (
                  <p className="text-[11px] text-on-surface-variant px-1">
                    Фильтр не нашёл текстовых моделей — показан полный список
                  </p>
                ) : null}
              </div>

              {fetchModelsError ? (
                <p className="text-[11px] text-error break-words px-1">
                  {fetchModelsError}
                </p>
              ) : null}
            </div>
          </div>

          {providerId === "custom" ? (
            <div className="space-y-1.5">
              <label
                htmlFor="modal-ai-base-url"
                className="block text-[12px] font-medium text-on-surface-variant px-1"
              >
                Base URL
              </label>
              <input
                id="modal-ai-base-url"
                type="text"
                value={baseUrl}
                onChange={(e) => {
                  setBaseUrl(sanitizeField(e.target.value));
                  resetTestStatus();
                }}
                placeholder="http://localhost:11434/v1"
                className="h-10 w-full rounded-[14px] bg-surface-high px-3.5 font-mono text-[12px] text-on-surface placeholder:text-on-surface-variant focus:outline-none"
              />
            </div>
          ) : (
            <div className="rounded-[14px] bg-surface-low px-3.5 py-2 font-mono text-[11px] text-on-surface-variant truncate">
              Endpoint: {baseUrl}
            </div>
          )}

          {testResult ? (
            (() => {
              if (testResult.ok) {
                return (
                  <div className="w-full min-w-0 rounded-2xl bg-ok-container text-ok px-4 py-3">
                    <p className="text-[12px] font-medium leading-snug break-words min-w-0 tabular-nums">
                      Подключение успешно · {testResult.latency_ms} ms
                      {testResult.resolved_model
                        ? ` · ${normalizeModelId(testResult.resolved_model)}`
                        : ""}
                    </p>
                  </div>
                );
              }

              const parsed = parseConnectionError(testResult.message);
              return (
                <div className="w-full min-w-0 rounded-2xl bg-error-container text-on-error-container px-4 py-3">
                  <div className="flex items-start justify-between gap-3 min-w-0">
                    <p className="text-[12px] font-medium leading-snug break-words min-w-0 flex-1">
                      {parsed.summary}
                    </p>
                    {parsed.details ? (
                      <button
                        type="button"
                        aria-expanded={showTestDetails}
                        onClick={() => setShowTestDetails((prev) => !prev)}
                        className="h-7 px-2.5 rounded-full bg-surface-container/60 hover:bg-surface-container text-[11px] font-medium text-on-surface inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors duration-150"
                      >
                        <span>{showTestDetails ? "Скрыть" : "Подробности"}</span>
                        {showTestDetails ? (
                          <ChevronUp size={12} strokeWidth={1.75} />
                        ) : (
                          <ChevronDown size={12} strokeWidth={1.75} />
                        )}
                      </button>
                    ) : null}
                  </div>
                  {showTestDetails && parsed.details ? (
                    <pre className="mt-2.5 rounded-[12px] bg-surface-container/75 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-on-surface break-all whitespace-pre-wrap max-h-32 overflow-y-auto select-text">
                      {parsed.details}
                    </pre>
                  ) : null}
                </div>
              );
            })()
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {configSaved ? (
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ok mr-1 whitespace-nowrap shrink-0">
                <Check size={14} strokeWidth={1.75} />
                Сохранено
              </span>
            ) : null}

            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={testingConnection || savingConfig}
              className="h-9 px-4 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
            >
              {testingConnection ? (
                <>
                  <Loader2
                    size={14}
                    strokeWidth={1.75}
                    className="animate-spin text-primary"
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
              className="h-9 px-5 rounded-full bg-primary text-on-primary hover:opacity-90 text-[12px] font-semibold whitespace-nowrap shrink-0 transition-opacity duration-150 disabled:opacity-50"
            >
              {savingConfig ? "Сохранение..." : "Сохранить"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
