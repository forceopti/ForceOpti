import { useEffect, useRef, useState } from "react";
import {
  FolderOpen,
  Gamepad2,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Zap,
} from "lucide-react";
import { GpuIcon } from "./icons/GpuIcon";
import type { NvidiaAppPowerMode, NvidiaStatus } from "../types/contract";

export interface NvidiaViewProps {
  status: NvidiaStatus | null;
  loading: boolean;
  busy: boolean;
  busySettingId: string | null;
  appExeName: string;
  appPowerMode: NvidiaAppPowerMode | null;
  appPowerLoading: boolean;
  appPowerBusy: boolean;
  onSelectAppExe: (exeName: string) => void;
  onPickGameExe: () => Promise<string | null>;
  onSetAppPowerMode: (exeName: string, mode: string) => void;
  onRefresh: () => void;
  onApplySetting: (settingId: string, value: string) => void;
  onApplyPreset: () => void;
  onRestoreBaseline: () => void;
}

const PRESET_GAMES: { exe: string; label: string }[] = [
  { exe: "cs2.exe", label: "CS2" },
  { exe: "RustClient.exe", label: "Rust" },
  { exe: "dota2.exe", label: "Dota 2" },
  { exe: "VALORANT-Win64-Shipping.exe", label: "Valorant" },
  { exe: "FortniteClient-Win64-Shipping.exe", label: "Fortnite" },
  { exe: "r5apex.exe", label: "Apex Legends" },
  { exe: "GTA5.exe", label: "GTA V" },
  { exe: "TslGame.exe", label: "PUBG" },
  { exe: "Cyberpunk2077.exe", label: "Cyberpunk 2077" },
  { exe: "cod.exe", label: "Call of Duty" },
];

function extractExeFileName(raw: string): string {
  const cleaned = raw.trim().replace(/^["']+|["']+$/g, "");
  if (!cleaned) return "cs2.exe";
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? cleaned;
}

const APP_POWER_OPTIONS: { value: string; label: string }[] = [
  { value: "inherited", label: "Как в глобальных" },
  { value: "normal", label: "Normal" },
  { value: "prefer_max", label: "Prefer Max Performance" },
];

const NVIDIA_UNAVAILABLE_HEADING = "Видеокарта NVIDIA не обнаружена";
const NVIDIA_GENERIC_MISSING_MESSAGES = new Set([
  "видеокарта nvidia не обнаружена",
  "видеокарта nvidia или nvapi64.dll не обнаружены",
]);

function getExtraUnavailableDetail(
  statusMessage?: string | null
): string | null {
  const raw = statusMessage?.trim();
  if (!raw) return null;
  const normalized = raw.replace(/[.]+$/, "").trim().toLowerCase();
  if (NVIDIA_GENERIC_MISSING_MESSAGES.has(normalized)) {
    return null;
  }
  return raw;
}

export function NvidiaView({
  status,
  loading,
  busy,
  busySettingId,
  appExeName,
  appPowerMode,
  appPowerLoading,
  appPowerBusy,
  onSelectAppExe,
  onPickGameExe,
  onSetAppPowerMode,
  onRefresh,
  onApplySetting,
  onApplyPreset,
  onRestoreBaseline,
}: NvidiaViewProps) {
  const isAvailable = Boolean(status?.available);
  const [exeInput, setExeInput] = useState(appExeName);
  const [selectedFullPath, setSelectedFullPath] = useState<string | null>(null);
  const [pickingExe, setPickingExe] = useState(false);
  const pickingExeRef = useRef(false);

  useEffect(() => {
    setExeInput((prev) => {
      const prevBase = extractExeFileName(prev).toLowerCase();
      if (prevBase === appExeName.toLowerCase() && (prev.includes("\\") || prev.includes("/"))) {
        return prev;
      }
      return appExeName;
    });
  }, [appExeName]);

  const handleSubmitExe = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = exeInput.trim();
    if (!cleaned) return;
    if (cleaned.includes("\\") || cleaned.includes("/")) {
      setSelectedFullPath(cleaned);
    } else {
      setSelectedFullPath(null);
    }
    onSelectAppExe(extractExeFileName(cleaned));
  };

  const handleBrowseExe = async () => {
    if (pickingExeRef.current || appPowerLoading || appPowerBusy) return;
    pickingExeRef.current = true;
    setPickingExe(true);
    try {
      const picked = await onPickGameExe();
      if (picked) {
        setExeInput(picked);
        setSelectedFullPath(picked);
        onSelectAppExe(extractExeFileName(picked));
      }
    } finally {
      pickingExeRef.current = false;
      setPickingExe(false);
    }
  };

  const shortExeTitle = extractExeFileName(appPowerMode?.exe_name ?? appExeName);
  const extraUnavailableDetail = getExtraUnavailableDetail(
    status?.status_message
  );

  return (
    <div className="p-5 space-y-4 max-w-[1440px] mx-auto">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-on-surface leading-tight">
              Профиль NVIDIA DRS
            </h1>
            {isAvailable && status?.driver_version ? (
              <span className="h-6 px-3 rounded-full bg-secondary-container text-on-secondary-container tabular-nums text-[11px] font-medium inline-flex items-center whitespace-nowrap shrink-0">
                Driver {status.driver_version}
                {status.driver_branch ? ` · ${status.driver_branch}` : ""}
              </span>
            ) : null}
            {isAvailable && status?.has_baseline ? (
              <span className="h-6 px-3 rounded-full bg-ok-container text-ok text-[11px] font-medium inline-flex items-center whitespace-nowrap shrink-0">
                Снимок сохранён
              </span>
            ) : null}
          </div>
          <p className="text-[13px] text-on-surface-variant">
            Глобальный профиль драйвера (Base Profile) и точечный Power
            Management для игр
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isAvailable ? (
            <>
              <button
                type="button"
                onClick={onApplyPreset}
                disabled={busy || loading || appPowerBusy}
                className="h-9 px-4 rounded-full bg-primary text-on-primary hover:opacity-90 text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-opacity duration-150 disabled:opacity-50"
              >
                {busy && busySettingId === "__preset__" ? (
                  <Loader2
                    size={14}
                    strokeWidth={1.75}
                    className="animate-spin"
                  />
                ) : (
                  <Zap size={14} strokeWidth={1.75} />
                )}
                <span>Применить игровой пресет</span>
              </button>

              <button
                type="button"
                onClick={onRestoreBaseline}
                disabled={busy || loading || appPowerBusy}
                className="h-9 px-4 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
              >
                {busy && busySettingId === "__restore__" ? (
                  <Loader2
                    size={14}
                    strokeWidth={1.75}
                    className="animate-spin text-primary"
                  />
                ) : (
                  <RotateCcw
                    size={14}
                    strokeWidth={1.75}
                    className="text-on-surface-variant"
                  />
                )}
                <span>Откатить к исходным</span>
              </button>
            </>
          ) : null}

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading || busy || appPowerBusy}
            className="h-9 px-4 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
          >
            <RefreshCw
              size={14}
              strokeWidth={1.75}
              className={
                loading ? "animate-spin text-primary" : "text-on-surface-variant"
              }
            />
            <span>Обновить</span>
          </button>
        </div>
      </header>

      {loading && !status ? (
        <div className="fo-surface bg-surface-container rounded-[24px] px-5 py-12 text-center text-[13px] text-on-surface-variant">
          Чтение глобального профиля NVIDIA DRS...
        </div>
      ) : !isAvailable ? (
        <section className="fo-surface bg-surface-container rounded-[24px] p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0 flex-1">
            <span
              aria-hidden="true"
              className="w-10 h-10 rounded-[14px] bg-surface-high text-on-surface-variant inline-flex items-center justify-center shrink-0"
            >
              <Info size={18} strokeWidth={1.85} />
            </span>
            <div className="space-y-1 min-w-0">
              <h2 className="text-[15px] font-semibold text-on-surface">
                {NVIDIA_UNAVAILABLE_HEADING}
              </h2>
              <p className="text-[12px] text-on-surface-variant leading-relaxed">
                Этот раздел работает только на видеокартах NVIDIA с
                установленным драйвером (nvapi64.dll). Если у вас AMD или Intel
                — просто пропустите эту вкладку
              </p>
              {extraUnavailableDetail ? (
                <p className="text-[11px] text-on-surface-variant/80 leading-relaxed break-words">
                  {extraUnavailableDetail}
                </p>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="h-9 px-4 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
          >
            <RefreshCw
              size={14}
              strokeWidth={1.75}
              className={loading ? "animate-spin text-primary" : "text-on-surface-variant"}
            />
            <span>Проверить снова</span>
          </button>
        </section>
      ) : (
        <>
          <div className="fo-surface bg-surface-container rounded-[20px] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[12px] text-on-surface-variant">
            <div className="flex items-center gap-2 min-w-0">
              <SlidersHorizontal
                size={14}
                strokeWidth={1.75}
                className="text-primary shrink-0"
              />
              <span className="leading-snug">
                Игровой пресет: Base Profile (Shader Cache 10 GB · High
                Performance · Low Latency On · Threaded Auto · Power Normal) +
                профиль cs2.exe (Prefer Max Performance).
              </span>
            </div>
            <span className="text-[11px] font-medium text-on-surface whitespace-nowrap shrink-0">
              Base + App Profile
            </span>
          </div>

          <section className="fo-surface bg-surface-container rounded-[24px] p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                <span
                  aria-hidden="true"
                  className="w-8 h-8 rounded-[12px] bg-sticker-indigo-bg text-sticker-indigo-fg inline-flex items-center justify-center shrink-0"
                >
                  <Gamepad2 size={16} strokeWidth={1.85} />
                </span>
                <h2 className="text-[14px] font-semibold text-on-surface">
                  Профиль игры ({shortExeTitle}) — Power Management
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-surface-high font-mono text-[11px] text-on-surface-variant">
                  0x1057EB71
                </span>
                {appPowerMode ? (
                  <span
                    className={[
                      "px-2.5 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0",
                      appPowerMode.profile_found
                        ? "bg-ok-container text-ok"
                        : "bg-surface-high text-on-surface-variant",
                    ].join(" ")}
                  >
                    {appPowerMode.profile_found
                      ? appPowerMode.profile_name || "Профиль найден"
                      : "Пользовательский профиль"}
                  </span>
                ) : null}
                {appPowerMode ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-primary-container text-on-primary-container text-[11px] font-medium whitespace-nowrap shrink-0">
                    {appPowerMode.mode_label}
                  </span>
                ) : null}
              </div>

              <div
                role="group"
                aria-label="Режим питания профиля игры"
                className="rounded-full bg-surface-high p-1 inline-flex flex-wrap items-center gap-0.5 shrink-0"
              >
                {APP_POWER_OPTIONS.map((opt) => {
                  const isSelected = appPowerMode?.mode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={appPowerBusy || appPowerLoading || busy}
                      aria-pressed={isSelected}
                      onClick={() =>
                        onSetAppPowerMode(
                          appPowerMode?.exe_name ?? appExeName,
                          opt.value
                        )
                      }
                      className={[
                        "h-8 px-3.5 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50",
                        isSelected
                          ? "bg-primary text-on-primary font-semibold"
                          : "text-on-surface-variant hover:text-on-surface hover:bg-surface-highest/70",
                      ].join(" ")}
                    >
                      {opt.label}
                    </button>
                  );
                })}
                {appPowerBusy || appPowerLoading ? (
                  <Loader2
                    size={14}
                    strokeWidth={1.75}
                    className="animate-spin text-primary mx-1.5 shrink-0"
                  />
                ) : null}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                {PRESET_GAMES.map((game) => {
                  const isCurrent = shortExeTitle.toLowerCase() === game.exe.toLowerCase();
                  return (
                    <button
                      key={game.exe}
                      type="button"
                      title={game.exe}
                      disabled={appPowerLoading || appPowerBusy}
                      onClick={() => {
                        setSelectedFullPath(null);
                        setExeInput(game.exe);
                        onSelectAppExe(game.exe);
                      }}
                      className={[
                        "h-7 px-3 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50",
                        isCurrent
                          ? "bg-secondary-container text-on-secondary-container"
                          : "bg-surface-high hover:bg-surface-highest text-on-surface-variant hover:text-on-surface",
                      ].join(" ")}
                    >
                      {game.label}
                    </button>
                  );
                })}
              </div>

              <form
                onSubmit={handleSubmitExe}
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  type="text"
                  value={exeInput}
                  onChange={(e) => setExeInput(e.target.value)}
                  placeholder="game.exe или путь к .exe"
                  aria-label="Исполняемый файл игры"
                  className="h-8 flex-1 min-w-[200px] max-w-[360px] rounded-full bg-surface-high px-3.5 font-mono text-[11px] text-on-surface placeholder:text-on-surface-variant focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleBrowseExe()}
                  disabled={pickingExe || appPowerLoading || appPowerBusy}
                  className="h-8 px-3.5 rounded-full bg-surface-high hover:bg-surface-highest text-[11px] font-medium text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
                >
                  <FolderOpen
                    size={13}
                    strokeWidth={1.75}
                    className="text-on-surface-variant"
                  />
                  <span>Обзор...</span>
                </button>
                <button
                  type="submit"
                  disabled={
                    appPowerLoading || appPowerBusy || !exeInput.trim()
                  }
                  className="h-8 px-3.5 rounded-full bg-surface-high hover:bg-surface-highest text-[11px] font-medium text-on-surface whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
                >
                  Выбрать
                </button>
              </form>

              {selectedFullPath ? (
                <div
                  title={selectedFullPath}
                  className="font-mono text-[11px] text-on-surface-variant truncate"
                >
                  Путь: {selectedFullPath}
                </div>
              ) : null}
            </div>

            <p className="text-[12px] text-on-surface-variant leading-relaxed">
              Точечный режим для выбранной игры: Prefer Maximum Performance
              активируется только при запуске этого процесса, не повышая частоты
              GPU на рабочем столе.
              {appPowerMode && !appPowerMode.profile_found
                ? " Если профиль отсутствует в драйвере, он будет создан при выборе Normal или Prefer Max Performance."
                : ""}
            </p>
          </section>

          <section className="space-y-3">
            {status?.settings.map((item) => {
              const isRowBusy = busy && busySettingId === item.id;
              return (
                <article
                  key={item.id}
                  className="fo-surface bg-surface-container rounded-[24px] p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                      <span
                        aria-hidden="true"
                        className="w-8 h-8 rounded-[12px] bg-sticker-amber-bg text-sticker-amber-fg inline-flex items-center justify-center shrink-0"
                      >
                        <GpuIcon />
                      </span>
                      <h2 className="text-[14px] font-semibold text-on-surface">
                        {item.title}
                      </h2>
                      <span className="px-2.5 py-0.5 rounded-full bg-surface-high font-mono text-[11px] text-on-surface-variant">
                        {item.drs_id_hex}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-primary-container text-on-primary-container text-[11px] font-medium whitespace-nowrap shrink-0">
                        {item.current_label}
                      </span>
                    </div>

                    <div
                      role="group"
                      aria-label={item.title}
                      className="rounded-full bg-surface-high p-1 inline-flex flex-wrap items-center gap-0.5 shrink-0"
                    >
                      {item.options.map((opt) => {
                        const isSelected = item.current_value === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            disabled={busy || loading}
                            aria-pressed={isSelected}
                            onClick={() => onApplySetting(item.id, opt.value)}
                            className={[
                              "h-8 px-3.5 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50",
                              isSelected
                                ? "bg-primary text-on-primary font-semibold"
                                : "text-on-surface-variant hover:text-on-surface hover:bg-surface-highest/70",
                            ].join(" ")}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                      {isRowBusy ? (
                        <Loader2
                          size={14}
                          strokeWidth={1.75}
                          className="animate-spin text-primary mx-1.5 shrink-0"
                        />
                      ) : null}
                    </div>
                  </div>

                  <p className="text-[12px] text-on-surface-variant leading-relaxed">
                    {item.hint_ru}
                  </p>
                </article>
              );
            })}
          </section>
        </>
      )}
    </div>
  );
}
