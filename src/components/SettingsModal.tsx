import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  ExternalLink,
  FolderOpen,
  Github,
  KeyRound,
  Layers,
  Loader2,
  MessageSquare,
  Moon,
  Send,
  Snowflake,
  Sun,
  X,
} from "lucide-react";
import type { UiTheme } from "../types/contract";

export interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  appVersion: string;
  theme: UiTheme;
  glass: boolean;
  winterTheme: boolean;
  showLogoSnowflake: boolean;
  isAiConfigured: boolean;
  aiProviderLabel: string;
  onChangeTheme: (theme: UiTheme) => void;
  onToggleGlass: (enabled: boolean) => void;
  onToggleWinterTheme: (enabled: boolean) => void;
  onToggleLogoSnowflake: (enabled: boolean) => void;
  onOpenApiConfig: () => void;
  onOpenDataDir: () => Promise<void>;
  onOpenExternalUrl: (url: string) => Promise<void>;
}

const ACTION_COOLDOWN_MS = 500;

const FEEDBACK_LINKS: {
  id: string;
  label: string;
  sublabel: string;
  url: string;
  icon: "author" | "channel" | "guides" | "github";
}[] = [
  {
    id: "author",
    label: "Написать автору (баги / идеи)",
    sublabel: "t.me/Crystif",
    url: "https://t.me/Crystif",
    icon: "author",
  },
  {
    id: "channel",
    label: "Telegram-канал",
    sublabel: "t.me/forceopti",
    url: "https://t.me/forceopti",
    icon: "channel",
  },
  {
    id: "guides",
    label: "Сайт и гайды",
    sublabel: "forceopti.github.io/#guides",
    url: "https://forceopti.github.io/#guides",
    icon: "guides",
  },
  {
    id: "github",
    label: "GitHub",
    sublabel: "github.com/forceopti/ForceOpti",
    url: "https://github.com/forceopti/ForceOpti",
    icon: "github",
  },
];

function SettingSwitch({
  checked,
  label,
  onToggle,
}: {
  checked: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onToggle}
      className={[
        "w-11 h-6 rounded-full p-[3px] relative inline-flex items-center shrink-0 transition-colors duration-150",
        checked ? "bg-primary" : "bg-surface-highest",
      ].join(" ")}
    >
      <span
        aria-hidden="true"
        className={[
          "block w-[18px] h-[18px] rounded-full transition-transform duration-150",
          checked
            ? "bg-on-primary translate-x-5"
            : "bg-on-surface-variant translate-x-0",
        ].join(" ")}
      />
    </button>
  );
}

export function SettingsModal({
  open,
  onClose,
  appVersion,
  theme,
  glass,
  winterTheme,
  showLogoSnowflake,
  isAiConfigured,
  aiProviderLabel,
  onChangeTheme,
  onToggleGlass,
  onToggleWinterTheme,
  onToggleLogoSnowflake,
  onOpenApiConfig,
  onOpenDataDir,
  onOpenExternalUrl,
}: SettingsModalProps) {
  const [openingDir, setOpeningDir] = useState(false);
  const [openingLinkId, setOpeningLinkId] = useState<string | null>(null);

  const openingDirRef = useRef(false);
  const openingLinkRef = useRef(false);
  const openingDirTimerRef = useRef<number | null>(null);
  const openingLinkTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (openingDirTimerRef.current !== null) {
        window.clearTimeout(openingDirTimerRef.current);
        openingDirTimerRef.current = null;
      }
      if (openingLinkTimerRef.current !== null) {
        window.clearTimeout(openingLinkTimerRef.current);
        openingLinkTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleOpenDirClick = async () => {
    if (openingDirRef.current) return;
    openingDirRef.current = true;
    setOpeningDir(true);
    try {
      await onOpenDataDir();
    } finally {
      if (openingDirTimerRef.current !== null) {
        window.clearTimeout(openingDirTimerRef.current);
      }
      openingDirTimerRef.current = window.setTimeout(() => {
        openingDirRef.current = false;
        openingDirTimerRef.current = null;
        setOpeningDir(false);
      }, ACTION_COOLDOWN_MS);
    }
  };

  const handleOpenLinkClick = async (id: string, url: string) => {
    if (openingLinkRef.current) return;
    openingLinkRef.current = true;
    setOpeningLinkId(id);
    try {
      await onOpenExternalUrl(url);
    } finally {
      if (openingLinkTimerRef.current !== null) {
        window.clearTimeout(openingLinkTimerRef.current);
      }
      openingLinkTimerRef.current = window.setTimeout(() => {
        openingLinkRef.current = false;
        openingLinkTimerRef.current = null;
        setOpeningLinkId(null);
      }, ACTION_COOLDOWN_MS);
    }
  };

  const renderLinkIcon = (
    kind: "author" | "channel" | "guides" | "github"
  ) => {
    switch (kind) {
      case "author":
        return (
          <MessageSquare
            size={14}
            strokeWidth={1.75}
            className="text-primary shrink-0"
          />
        );
      case "channel":
        return (
          <Send size={14} strokeWidth={1.75} className="text-primary shrink-0" />
        );
      case "guides":
        return (
          <BookOpen
            size={14}
            strokeWidth={1.75}
            className="text-primary shrink-0"
          />
        );
      case "github":
        return (
          <Github
            size={14}
            strokeWidth={1.75}
            className="text-on-surface-variant shrink-0"
          />
        );
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={[
          "fo-surface w-full max-w-[600px] max-h-[88vh] flex flex-col bg-surface-container rounded-[28px] overflow-hidden",
          theme === "light" && glass ? "!bg-white/92" : "",
        ].join(" ")}
      >
        <div className="px-6 pt-5 pb-3 flex items-center justify-between gap-3 shrink-0">
          <div>
            <h2
              id="settings-modal-title"
              className="text-[18px] font-semibold tracking-[-0.015em] text-on-surface"
            >
              Настройки
            </h2>
            <p className="text-[12px] text-on-surface-variant mt-0.5">
              Оформление интерфейса, интеграции, данные и обратная связь
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть настройки"
            className="w-8 h-8 rounded-full bg-surface-high hover:bg-surface-highest text-on-surface-variant hover:text-on-surface inline-flex items-center justify-center shrink-0 transition-colors duration-150"
          >
            <X size={15} strokeWidth={1.85} />
          </button>
        </div>

        <div className="overflow-y-auto px-6 pb-6 pt-2 space-y-4">
          {/* Section 1: Appearance & Interface */}
          <section className="rounded-[20px] bg-surface-low p-4 space-y-3">
            <h3 className="text-[13px] font-semibold text-on-surface">
              Дизайн и интерфейс
            </h3>

            <div className="divide-y divide-outline-variant/40">
              <div className="py-2.5 first:pt-0 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-on-surface">
                    Тема оформления
                  </div>
                  <div className="text-[11px] text-on-surface-variant">
                    Тёмная или светлая палитра интерфейса
                  </div>
                </div>

                <div
                  role="group"
                  aria-label="Тема оформления"
                  className="p-1 rounded-full bg-surface-high inline-flex items-center gap-0.5 shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => onChangeTheme("dark")}
                    aria-pressed={theme === "dark"}
                    className={[
                      "h-7 px-3 rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors duration-150",
                      theme === "dark"
                        ? "bg-primary-container text-on-primary-container"
                        : "text-on-surface-variant hover:text-on-surface",
                    ].join(" ")}
                  >
                    <Moon size={13} strokeWidth={1.8} />
                    <span>Тёмная</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeTheme("light")}
                    aria-pressed={theme === "light"}
                    className={[
                      "h-7 px-3 rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors duration-150",
                      theme === "light"
                        ? "bg-primary-container text-on-primary-container"
                        : "text-on-surface-variant hover:text-on-surface",
                    ].join(" ")}
                  >
                    <Sun size={13} strokeWidth={1.8} />
                    <span>Светлая</span>
                  </button>
                </div>
              </div>

              <div className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0 flex items-start gap-2.5">
                  <Layers
                    size={15}
                    strokeWidth={1.75}
                    className="text-on-surface-variant shrink-0 mt-0.5"
                  />
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-on-surface">
                      Эффект стекла
                    </div>
                    <div className="text-[11px] text-on-surface-variant">
                      Полупрозрачные поверхности (добавляет нагрузку на GPU/DWM)
                    </div>
                  </div>
                </div>
                <SettingSwitch
                  checked={glass}
                  label="Эффект стекла"
                  onToggle={() => onToggleGlass(!glass)}
                />
              </div>

              <div className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0 flex items-start gap-2.5">
                  <Snowflake
                    size={15}
                    strokeWidth={1.75}
                    className="text-on-surface-variant shrink-0 mt-0.5"
                  />
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-on-surface">
                      Снегопад
                    </div>
                    <div className="text-[11px] text-on-surface-variant">
                      Лёгкий снег поверх окна и холодная подсветка шапки
                    </div>
                  </div>
                </div>
                <SettingSwitch
                  checked={winterTheme}
                  label="Снегопад"
                  onToggle={() => onToggleWinterTheme(!winterTheme)}
                />
              </div>

              <div className="py-2.5 last:pb-0 flex items-center justify-between gap-3">
                <div className="min-w-0 flex items-start gap-2.5">
                  <Snowflake
                    size={15}
                    strokeWidth={1.75}
                    className="text-on-surface-variant shrink-0 mt-0.5"
                  />
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-on-surface">
                      Снежинка рядом с логотипом
                    </div>
                    <div className="text-[11px] text-on-surface-variant">
                      Декоративная иконка рядом с ForceOpti в верхней панели
                    </div>
                  </div>
                </div>
                <SettingSwitch
                  checked={showLogoSnowflake}
                  label="Снежинка рядом с логотипом"
                  onToggle={() => onToggleLogoSnowflake(!showLogoSnowflake)}
                />
              </div>
            </div>
          </section>

          {/* Section 2: Integrations & Data */}
          <section className="rounded-[20px] bg-surface-low p-4 space-y-3">
            <h3 className="text-[13px] font-semibold text-on-surface">
              Интеграции и данные
            </h3>

            <div className="divide-y divide-outline-variant/40">
              <div className="py-2.5 first:pt-0 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex items-start gap-2.5">
                  <KeyRound
                    size={15}
                    strokeWidth={1.75}
                    className="text-on-surface-variant shrink-0 mt-0.5"
                  />
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13px] font-medium text-on-surface">
                        AI API
                      </span>
                      <span
                        className={[
                          "h-5 px-2 rounded-full text-[10px] font-semibold inline-flex items-center",
                          isAiConfigured
                            ? "bg-ok-container text-ok"
                            : "bg-warn-container text-warn",
                        ].join(" ")}
                      >
                        {isAiConfigured ? "Настроен" : "Не настроен"}
                      </span>
                    </div>
                    <div className="text-[11px] text-on-surface-variant">
                      {isAiConfigured
                        ? `Активный провайдер: ${aiProviderLabel}`
                        : "Нужен для AI-анализа процессов и генерации планов питания"}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenApiConfig();
                  }}
                  className="h-8 px-3.5 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150"
                >
                  <span>Настроить API</span>
                </button>
              </div>

              <div className="py-2.5 last:pb-0 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex items-start gap-2.5">
                  <FolderOpen
                    size={15}
                    strokeWidth={1.75}
                    className="text-on-surface-variant shrink-0 mt-0.5"
                  />
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-on-surface">
                      Папка данных ForceOpti
                    </div>
                    <div className="text-[11px] text-on-surface-variant">
                      Хранит baseline.json, профили питания и настройки
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={openingDir}
                  onClick={() => void handleOpenDirClick()}
                  className="h-8 px-3.5 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
                >
                  {openingDir ? (
                    <Loader2
                      size={13}
                      strokeWidth={1.75}
                      className="animate-spin text-primary shrink-0"
                    />
                  ) : (
                    <FolderOpen
                      size={13}
                      strokeWidth={1.75}
                      className="text-on-surface-variant shrink-0"
                    />
                  )}
                  <span>Открыть папку данных</span>
                </button>
              </div>
            </div>
          </section>

          {/* Section 3: Feedback & About */}
          <section className="rounded-[20px] bg-surface-low p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src="/logo.png"
                  alt=""
                  aria-hidden="true"
                  className="w-7 h-7 rounded-[8px] object-cover shrink-0 select-none"
                />
                <div className="min-w-0">
                  <h3 className="text-[13px] font-semibold text-on-surface leading-tight">
                    Обратная связь и о программе
                  </h3>
                  <p className="text-[11px] text-on-surface-variant">
                    ForceOpti для Windows · прозрачные системные оптимизации
                  </p>
                </div>
              </div>

              <span className="h-6 px-2.5 rounded-full bg-secondary-container text-on-secondary-container font-mono tabular-nums text-[11px] font-semibold inline-flex items-center whitespace-nowrap shrink-0">
                v{appVersion}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {FEEDBACK_LINKS.map((item) => {
                const isOpening = openingLinkId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={openingLinkId !== null}
                    onClick={() => void handleOpenLinkClick(item.id, item.url)}
                    className="rounded-[16px] bg-surface-high hover:bg-surface-highest px-3.5 py-2.5 text-left flex items-center justify-between gap-2.5 transition-colors duration-150 disabled:opacity-60"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isOpening ? (
                        <Loader2
                          size={14}
                          strokeWidth={1.75}
                          className="animate-spin text-primary shrink-0"
                        />
                      ) : (
                        renderLinkIcon(item.icon)
                      )}
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-on-surface truncate">
                          {item.label}
                        </div>
                        <div className="text-[11px] text-on-surface-variant truncate">
                          {item.sublabel}
                        </div>
                      </div>
                    </div>
                    <ExternalLink
                      size={13}
                      strokeWidth={1.75}
                      className="text-on-surface-variant shrink-0"
                    />
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
