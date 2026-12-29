import { useCallback, useEffect, useState } from "react";
import {
  Copy,
  Layers,
  Loader2,
  Minus,
  Moon,
  ShieldCheck,
  Square,
  Sun,
  X,
} from "lucide-react";
import forceoptiLogo from "../assets/forceopti-logo.svg";
import {
  windowClose,
  windowIsMaximized,
  windowMinimize,
  windowToggleMaximize,
} from "../lib/tauri";
import type { NavTab, UiTheme } from "../types/contract";

export interface TitlebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  isAdmin: boolean;
  driftCount: number;
  isAiConfigured: boolean;
  restoreBusy: boolean;
  theme: UiTheme;
  glass: boolean;
  onChangeTheme: (theme: UiTheme) => void;
  onToggleGlass: (glass: boolean) => void;
  onCreateRestorePoint: () => void;
  onOpenApiConfig: () => void;
  isPreviewMode: boolean;
}

const NAV_TABS: { id: NavTab; label: string }[] = [
  { id: "dashboard", label: "Deck" },
  { id: "system", label: "System" },
  { id: "tweaks", label: "Tweaks" },
  { id: "power", label: "Power" },
  { id: "nvidia", label: "NVIDIA" },
  { id: "cleaner", label: "Clean" },
];

export function Titlebar({
  activeTab,
  onSelectTab,
  isAdmin,
  driftCount,
  isAiConfigured,
  restoreBusy,
  theme,
  glass,
  onChangeTheme,
  onToggleGlass,
  onCreateRestorePoint,
  onOpenApiConfig,
  isPreviewMode,
}: TitlebarProps) {
  const [isMaximized, setIsMaximized] = useState(false);

  const syncMaximized = useCallback(async () => {
    try {
      const maximized = await windowIsMaximized();
      setIsMaximized(maximized);
    } catch {
      setIsMaximized(false);
    }
  }, []);

  useEffect(() => {
    void syncMaximized();
    const handleResize = () => {
      void syncMaximized();
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [syncMaximized]);

  const handleToggleMaximize = async () => {
    try {
      await windowToggleMaximize();
      await syncMaximized();
    } catch {
      // ignore window API errors outside Tauri runtime
    }
  };

  return (
    <header className="fo-surface-bar h-14 shrink-0 bg-surface-low px-3 flex items-center gap-1 select-none overflow-hidden">
      <div
        data-tauri-drag-region
        className="flex items-center gap-2 pr-1.5 h-full shrink-0"
      >
        <img
          src={forceoptiLogo}
          alt=""
          aria-hidden="true"
          className="w-6 h-6 shrink-0 pointer-events-none select-none"
        />
        <span className="text-[15px] font-semibold text-on-surface tracking-[-0.01em] leading-none whitespace-nowrap shrink-0 pointer-events-none">
          ForceOpti
        </span>

        {isPreviewMode ? (
          <span className="h-5 px-2 rounded-full bg-surface-container text-[11px] font-medium text-on-surface-variant inline-flex items-center pointer-events-none whitespace-nowrap shrink-0">
            Preview
          </span>
        ) : null}
      </div>

      <div data-tauri-drag-region className="flex-1 min-w-[4px] h-full" />

      <nav
        role="tablist"
        aria-label="Основные разделы"
        className="bg-surface-container/80 rounded-full p-1 inline-flex items-center gap-0.5 shrink-0"
      >
        {NAV_TABS.map(({ id, label }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onSelectTab(id)}
              className={[
                "h-8 px-2.5 xl:px-3 rounded-full text-[13px] font-medium whitespace-nowrap shrink-0 inline-flex items-center transition-colors duration-150",
                isActive
                  ? "bg-primary-container text-on-primary-container"
                  : "text-on-surface-variant hover:text-on-surface hover:bg-surface-high/60",
              ].join(" ")}
            >
              {label}
            </button>
          );
        })}
      </nav>

      <div data-tauri-drag-region className="flex-1 min-w-[4px] h-full" />

      <div className="flex items-center gap-1 xl:gap-1.5 h-full shrink-0">
        {driftCount > 0 ? (
          <button
            type="button"
            onClick={() => onSelectTab("tweaks")}
            title="Обнаружено расхождение применённых твиков с системой"
            className="h-7 px-2.5 rounded-full bg-error-container text-on-error-container tabular-nums text-[11px] font-medium inline-flex items-center whitespace-nowrap shrink-0"
          >
            DRIFT: {driftCount}
          </button>
        ) : null}

        <span
          className={[
            "h-7 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center whitespace-nowrap shrink-0 pointer-events-none",
            isAdmin
              ? "bg-ok-container text-ok"
              : "bg-error-container text-on-error-container",
          ].join(" ")}
          title={
            isAdmin
              ? "Сеанс запущен с правами администратора"
              : "Сеанс запущен без прав администратора"
          }
        >
          {isAdmin ? "ADMIN" : "USER"}
        </span>

        <button
          type="button"
          onClick={onOpenApiConfig}
          title="Настройки AI-провайдеров и ключей"
          className="h-7 px-2.5 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150"
        >
          <span
            aria-hidden="true"
            className={[
              "w-2 h-2 rounded-full shrink-0",
              isAiConfigured ? "bg-ok" : "bg-warn",
            ].join(" ")}
          />
          <span>API</span>
        </button>

        <div
          role="group"
          aria-label="Тема интерфейса"
          className="h-7 p-0.5 rounded-full bg-surface-container inline-flex items-center gap-0.5 shrink-0"
        >
          <button
            type="button"
            onClick={() => onChangeTheme("dark")}
            aria-pressed={theme === "dark"}
            aria-label="Тёмная тема"
            title="Тёмная тема"
            className={[
              "w-7 h-6 rounded-full inline-flex items-center justify-center shrink-0 transition-colors duration-150",
              theme === "dark"
                ? "bg-primary-container text-on-primary-container"
                : "text-on-surface-variant hover:text-on-surface",
            ].join(" ")}
          >
            <Moon size={13} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            onClick={() => onChangeTheme("light")}
            aria-pressed={theme === "light"}
            aria-label="Светлая тема"
            title="Светлая тема"
            className={[
              "w-7 h-6 rounded-full inline-flex items-center justify-center shrink-0 transition-colors duration-150",
              theme === "light"
                ? "bg-primary-container text-on-primary-container"
                : "text-on-surface-variant hover:text-on-surface",
            ].join(" ")}
          >
            <Sun size={13} strokeWidth={1.8} />
          </button>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={glass}
          aria-label="Эффект стекла"
          onClick={() => onToggleGlass(!glass)}
          title="Эффект стекла (добавляет нагрузку на GPU/DWM)"
          className={[
            "w-7 h-7 rounded-full inline-flex items-center justify-center shrink-0 transition-colors duration-150",
            glass
              ? "bg-primary-container text-primary"
              : "bg-surface-high hover:bg-surface-highest text-on-surface-variant hover:text-on-surface",
          ].join(" ")}
        >
          <Layers size={14} strokeWidth={1.8} />
        </button>

        <button
          type="button"
          onClick={onCreateRestorePoint}
          disabled={restoreBusy}
          title="Создать точку восстановления Windows"
          aria-label="Создать точку восстановления Windows"
          className="h-7 px-2 xl:px-2.5 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
        >
          {restoreBusy ? (
            <Loader2
              size={13}
              strokeWidth={1.75}
              className="animate-spin text-primary shrink-0"
            />
          ) : (
            <ShieldCheck
              size={13}
              strokeWidth={1.75}
              className="text-on-surface-variant shrink-0"
            />
          )}
          <span className="hidden min-[1140px]:inline">Бэкап</span>
        </button>

        <div className="flex items-center gap-0.5 pl-0.5 shrink-0">
          <button
            type="button"
            onClick={() => void windowMinimize()}
            aria-label="Свернуть окно"
            className="w-7 h-7 rounded-full flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-high shrink-0 transition-colors duration-150"
          >
            <Minus size={14} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => void handleToggleMaximize()}
            aria-label={isMaximized ? "Восстановить окно" : "Развернуть окно"}
            className="w-7 h-7 rounded-full flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-high shrink-0 transition-colors duration-150"
          >
            {isMaximized ? (
              <Copy size={12} strokeWidth={1.75} />
            ) : (
              <Square size={12} strokeWidth={1.75} />
            )}
          </button>
          <button
            type="button"
            onClick={() => void windowClose()}
            aria-label="Закрыть окно"
            className="w-7 h-7 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-error-container hover:text-on-error-container shrink-0 transition-colors duration-150"
          >
            <X size={14} strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </header>
  );
}
