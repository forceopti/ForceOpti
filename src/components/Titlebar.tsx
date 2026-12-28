import { useCallback, useEffect, useState } from "react";
import { Copy, Loader2, Minus, ShieldCheck, Square, X } from "lucide-react";
import {
  windowClose,
  windowIsMaximized,
  windowMinimize,
  windowToggleMaximize,
} from "../lib/tauri";

import type { UiTheme } from "../types/contract";

export interface TitlebarProps {
  isAdmin: boolean;
  restoreBusy: boolean;
  theme: UiTheme;
  onChangeTheme: (theme: UiTheme) => void;
  onCreateRestorePoint: () => void;
  onOpenDrawer?: () => void;
  isPreviewMode: boolean;
}

export function Titlebar({
  isAdmin,
  restoreBusy,
  theme,
  onChangeTheme,
  onCreateRestorePoint,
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
    <header className="fo-surface h-11 shrink-0 bg-[#09090B] border-b border-[#222226] flex items-center select-none">
      <div
        data-tauri-drag-region
        className="flex items-center gap-3 pl-4 pr-3 h-full"
      >
        <div className="flex items-center gap-2 pointer-events-none">
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <rect x="2" y="2" width="12" height="3" fill="#B8FF00" />
            <rect x="2" y="7" width="8" height="3" fill="#B8FF00" />
            <rect x="2" y="12" width="4" height="2" fill="#B8FF00" />
          </svg>
          <span className="text-[14px] font-semibold text-[#EDEDED] leading-none">
            ForceOpti
          </span>
          <span className="font-mono tabular-nums text-[11px] text-[#71717A] leading-none">
            v0.1
          </span>
        </div>

        <span
          className="h-5 px-2 rounded-[4px] border border-[#222226] bg-[#111113] font-mono text-[11px] tracking-[0.02em] text-[#EDEDED] inline-flex items-center gap-1.5 pointer-events-none"
          title={
            isAdmin
              ? "Сеанс запущен с правами администратора"
              : "Сеанс запущен без прав администратора"
          }
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: isAdmin ? "#4CC38A" : "#E5484D" }}
          />
          {isAdmin ? "ADMIN" : "USER"}
        </span>

        {isPreviewMode ? (
          <span className="font-mono text-[11px] text-[#71717A] pointer-events-none">
            Preview
          </span>
        ) : null}
      </div>

      <div data-tauri-drag-region className="flex-1 h-full" />

      <div className="flex items-center h-full shrink-0">
        <div
          role="group"
          aria-label="Тема интерфейса"
          title="Liquid Glass использует blur/DWM и чуть больше нагружает GPU по сравнению с Matte"
          className="h-7 p-0.5 mr-2 rounded-[6px] border border-[#222226] bg-[#111113] inline-flex items-center gap-0.5"
        >
          <button
            type="button"
            onClick={() => onChangeTheme("matte")}
            aria-pressed={theme === "matte"}
            className={[
              "h-6 px-2 rounded-[4px] font-mono text-[11px] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
              theme === "matte"
                ? "bg-[#18181B] text-[#EDEDED] border border-[#303036]"
                : "text-[#71717A] hover:text-[#EDEDED] border border-transparent",
            ].join(" ")}
          >
            Matte
          </button>
          <button
            type="button"
            onClick={() => onChangeTheme("glass")}
            aria-pressed={theme === "glass"}
            className={[
              "h-6 px-2 rounded-[4px] font-mono text-[11px] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
              theme === "glass"
                ? "bg-[#18181B] text-[#B8FF00] border border-[#303036]"
                : "text-[#71717A] hover:text-[#EDEDED] border border-transparent",
            ].join(" ")}
          >
            Glass
          </button>
        </div>

        <button
          type="button"
          onClick={onCreateRestorePoint}
          disabled={restoreBusy}
          className="h-7 px-3 rounded-[6px] border border-[#222226] bg-[#111113] hover:bg-[#18181B] hover:border-[#303036] text-[12px] font-medium text-[#EDEDED] inline-flex items-center gap-2 transition-[background-color,border-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-50"
        >
          {restoreBusy ? (
            <Loader2
              size={14}
              strokeWidth={1.5}
              className="animate-spin text-[#B8FF00] shrink-0"
            />
          ) : (
            <ShieldCheck
              size={14}
              strokeWidth={1.5}
              className="text-[#A1A1AA] shrink-0"
            />
          )}
          <span>Создать точку восстановления</span>
        </button>

        <div className="h-4 w-px bg-[#222226] mx-2" aria-hidden="true" />

        <div className="flex items-center h-full">
          <button
            type="button"
            onClick={() => void windowMinimize()}
            aria-label="Свернуть окно"
            className="w-9 h-11 flex items-center justify-center text-[#A1A1AA] hover:text-[#EDEDED] hover:bg-[#18181B] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
          >
            <Minus size={16} strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={() => void handleToggleMaximize()}
            aria-label={isMaximized ? "Восстановить окно" : "Развернуть окно"}
            className="w-9 h-11 flex items-center justify-center text-[#A1A1AA] hover:text-[#EDEDED] hover:bg-[#18181B] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
          >
            {isMaximized ? (
              <Copy size={14} strokeWidth={1.5} />
            ) : (
              <Square size={14} strokeWidth={1.5} />
            )}
          </button>
          <button
            type="button"
            onClick={() => void windowClose()}
            aria-label="Закрыть окно"
            className="w-9 h-11 flex items-center justify-center text-[#A1A1AA] hover:bg-[#E5484D]/15 hover:text-[#E5484D] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
          >
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>
      </div>
    </header>
  );
}
