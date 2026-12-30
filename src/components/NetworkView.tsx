import { useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  Eye,
  Globe,
  Loader2,
  Network,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Wifi,
  Zap,
} from "lucide-react";
import type {
  DnsPresetId,
  NetworkOverview,
  NetworkPingReport,
  NetworkTweakItem,
} from "../types/contract";

export interface NetworkViewProps {
  overview: NetworkOverview | null;
  loading: boolean;
  pingReport: NetworkPingReport | null;
  pingBusy: boolean;
  pingError: string | null;
  busyTweakIds: Set<string>;
  revertingAllNetwork: boolean;
  flushDnsBusy: boolean;
  flushDnsStatus: { success: boolean; text: string } | null;
  dnsPresetBusy: boolean;
  lastDnsCmd: string | null;
  isAdmin: boolean;
  onRefreshNetwork: () => void;
  onRunPingTest: () => void;
  onToggleNetworkTweak: (tweak: NetworkTweakItem) => void;
  onRevertNetworkTweak: (tweak: NetworkTweakItem) => void;
  onRevertAllNetworkTweaks: () => void;
  onFlushDns: () => void;
  onSelectDnsPreset: (preset: DnsPresetId) => void;
}

type CodeField = "apply_cmd" | "revert_cmd" | "check_cmd";

const CODE_BLOCKS: { key: CodeField; label: string; fieldName: string }[] = [
  { key: "apply_cmd", label: "Применение", fieldName: "apply_cmd" },
  { key: "revert_cmd", label: "Откат", fieldName: "revert_cmd" },
  { key: "check_cmd", label: "Проверка", fieldName: "check_cmd" },
];

const DNS_PRESETS: {
  id: DnsPresetId;
  label: string;
  sublabel: string;
  previewCmd: string;
}[] = [
  {
    id: "dhcp",
    label: "Авто (DHCP)",
    sublabel: "Провайдер / роутер",
    previewCmd:
      "Set-DnsClientServerAddress -InterfaceIndex <ActiveIdx> -ResetServerAddresses",
  },
  {
    id: "cloudflare",
    label: "Cloudflare",
    sublabel: "1.1.1.1 · 1.0.0.1",
    previewCmd:
      "Set-DnsClientServerAddress -InterfaceIndex <ActiveIdx> -ServerAddresses @('1.1.1.1','1.0.0.1')",
  },
  {
    id: "google",
    label: "Google",
    sublabel: "8.8.8.8 · 8.8.4.4",
    previewCmd:
      "Set-DnsClientServerAddress -InterfaceIndex <ActiveIdx> -ServerAddresses @('8.8.8.8','8.8.4.4')",
  },
];

function formatMs(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return "н/д";
  return `${val.toFixed(1)} ms`;
}

export function NetworkView({
  overview,
  loading,
  pingReport,
  pingBusy,
  pingError,
  busyTweakIds,
  revertingAllNetwork,
  flushDnsBusy,
  flushDnsStatus,
  dnsPresetBusy,
  lastDnsCmd,
  isAdmin,
  onRefreshNetwork,
  onRunPingTest,
  onToggleNetworkTweak,
  onRevertNetworkTweak,
  onRevertAllNetworkTweaks,
  onFlushDns,
  onSelectDnsPreset,
}: NetworkViewProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const toggleCode = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleCopy = async (copyId: string, text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedKey(copyId);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey(null);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      // clipboard API unavailable
    }
  };

  const adapter = overview?.adapter ?? null;
  const tweaks = overview?.tweaks ?? [];
  const revertableNetworkCount = tweaks.filter(
    (t) => t.enabled && t.applied_by_app && !t.is_pre_existing
  ).length;
  const isLocalTunReply = Boolean(
    pingReport &&
      (pingReport.local_tun_reply ||
        (pingReport.avg_ms !== null && pingReport.avg_ms < 1.0) ||
        (Boolean(adapter?.vpn_tun_active) &&
          pingReport.targets.some(
            (t) => t.received > 0 && t.min_ms !== null && t.min_ms <= 0
          )))
  );
  const activeDnsPreset = adapter?.dns_preset ?? "dhcp";
  const selectedPresetMeta =
    DNS_PRESETS.find((p) => p.id === activeDnsPreset) ?? DNS_PRESETS[0];
  const dnsCmdPreview =
    lastDnsCmd ||
    selectedPresetMeta.previewCmd.replace(
      "<ActiveIdx>",
      adapter ? String(adapter.interface_index) : "Active"
    );

  return (
    <div className="p-5 space-y-4 max-w-[1440px] mx-auto">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-on-surface leading-tight">
              Сеть и стабильность
            </h1>
            {adapter ? (
              <span className="h-6 px-3 rounded-full bg-secondary-container text-on-secondary-container text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
                {adapter.connection_type === "Wi-Fi" ? (
                  <Wifi size={12} strokeWidth={1.8} />
                ) : (
                  <Network size={12} strokeWidth={1.8} />
                )}
                <span>{adapter.connection_type}</span>
                <span className="opacity-60">·</span>
                <span className="tabular-nums">{adapter.link_speed}</span>
              </span>
            ) : null}
          </div>
          <p className="text-[13px] text-on-surface-variant">
            Диагностика сетевой карты, замер пинга и джиттера, безопасные
            твики без сброса сетевого стека
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onRefreshNetwork}
            disabled={loading}
            className="h-9 px-4 rounded-full bg-primary text-on-primary hover:opacity-90 text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-opacity duration-150 disabled:opacity-50"
          >
            <RefreshCw
              size={14}
              strokeWidth={1.75}
              className={loading ? "animate-spin" : ""}
            />
            <span>Проверить сеть</span>
          </button>
        </div>
      </header>

      {!isAdmin ? (
        <div className="bg-error-container text-on-error-container rounded-[16px] px-4 py-2.5 flex items-center gap-2.5 text-[12px]">
          <span>
            Режим пользователя. Для изменения параметров реестра HKLM, настроек
            адаптера и смены DNS требуются права администратора.
          </span>
        </div>
      ) : null}

      {/* Block 1: Adapter Diagnostics */}
      <section className="fo-surface bg-surface-container rounded-[24px] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              aria-hidden="true"
              className="w-8 h-8 rounded-[12px] bg-sticker-indigo-bg text-sticker-indigo-fg inline-flex items-center justify-center shrink-0"
            >
              {adapter?.connection_type === "Wi-Fi" ? (
                <Wifi size={16} strokeWidth={1.85} />
              ) : (
                <Network size={16} strokeWidth={1.85} />
              )}
            </span>
            <div className="min-w-0">
              <h2 className="text-[14px] font-semibold text-on-surface leading-tight">
                Диагностика сети и адаптера
              </h2>
              <p className="text-[12px] text-on-surface-variant truncate">
                {adapter
                  ? `${adapter.interface_description} (${adapter.name})`
                  : loading
                    ? "Определение активного сетевого адаптера..."
                    : overview?.adapter_error || "Активный сетевой адаптер не найден"}
              </p>
            </div>
          </div>

          {adapter ? (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {adapter.vpn_tun_active ? (
                <span className="h-6 px-2.5 rounded-full bg-surface-high text-on-surface-variant text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
                  <span>
                    Активен VPN/TUN
                    {adapter.vpn_tun_adapter
                      ? ` (${adapter.vpn_tun_adapter})`
                      : ""}
                  </span>
                </span>
              ) : null}
              {adapter.driver_outdated ? (
                <span className="h-6 px-2.5 rounded-full bg-warn-container text-warn text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
                  <AlertTriangle size={12} strokeWidth={1.85} />
                  <span>Драйвер устарел — возможны обрывы</span>
                </span>
              ) : null}
              {adapter.power_saving_risk ? (
                <span className="h-6 px-2.5 rounded-full bg-warn-container text-warn text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
                  <AlertTriangle size={12} strokeWidth={1.85} />
                  <span>Энергосбережение активно</span>
                </span>
              ) : (
                <span className="h-6 px-2.5 rounded-full bg-ok-container text-ok text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
                  <ShieldCheck size={12} strokeWidth={1.85} />
                  <span>Питание адаптера в норме</span>
                </span>
              )}
            </div>
          ) : null}
        </div>

        {loading && !adapter ? (
          <div className="py-6 text-center text-[12px] text-on-surface-variant">
            Чтение параметров сетевой карты и DNS...
          </div>
        ) : adapter ? (
          <div className="grid grid-cols-4 gap-3">
            <div className="rounded-[16px] bg-surface-high/70 p-3.5 space-y-1 min-w-0">
              <div className="text-[11px] font-medium text-on-surface-variant">
                Адаптер и линк
              </div>
              <div
                title={adapter.interface_description}
                className="text-[13px] font-semibold text-on-surface truncate"
              >
                {adapter.name}
              </div>
              <div className="text-[11px] text-on-surface-variant tabular-nums">
                {adapter.connection_type} · {adapter.link_speed}
              </div>
            </div>

            <div className="rounded-[16px] bg-surface-high/70 p-3.5 space-y-1 min-w-0">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-medium text-on-surface-variant">
                  Драйвер сетевой карты
                </span>
                {adapter.driver_outdated ? (
                  <span className="px-2 py-0.5 rounded-full bg-warn-container text-warn text-[10px] font-semibold shrink-0">
                    Устарел
                  </span>
                ) : null}
              </div>
              <div className="text-[13px] font-semibold text-on-surface tabular-nums truncate">
                {adapter.driver_version}
              </div>
              <div className="text-[11px] text-on-surface-variant tabular-nums">
                {adapter.driver_date
                  ? `${adapter.driver_date}${adapter.driver_age_years !== null ? ` (${adapter.driver_age_years.toFixed(1)} г.)` : ""}`
                  : "Дата не указана"}
              </div>
            </div>

            <div className="rounded-[16px] bg-surface-high/70 p-3.5 space-y-1 min-w-0">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-medium text-on-surface-variant">
                  Энергосбережение (EEE)
                </span>
                <span
                  className={[
                    "px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0",
                    adapter.power_saving_risk
                      ? "bg-warn-container text-warn"
                      : "bg-ok-container text-ok",
                  ].join(" ")}
                >
                  {adapter.power_saving_risk ? "Риск обрывов" : "ОК"}
                </span>
              </div>
              <div className="text-[12px] font-medium text-on-surface leading-snug">
                {adapter.power_saving_detail_ru}
              </div>
            </div>

            <div className="rounded-[16px] bg-surface-high/70 p-3.5 space-y-1 min-w-0">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-medium text-on-surface-variant">
                  Текущий DNS-сервер
                </span>
                <span className="px-2 py-0.5 rounded-full bg-surface-container text-on-surface-variant text-[10px] font-medium shrink-0">
                  {adapter.is_dhcp_dns ? "DHCP" : "Статический"}
                </span>
              </div>
              <div className="font-mono text-[12px] font-semibold text-on-surface truncate tabular-nums">
                {adapter.dns_servers.length > 0
                  ? adapter.dns_servers.slice(0, 2).join(", ")
                  : "Автоматически"}
              </div>
              <div className="text-[11px] text-on-surface-variant">
                {adapter.dns_preset === "cloudflare"
                  ? "Cloudflare DNS"
                  : adapter.dns_preset === "google"
                    ? "Google Public DNS"
                    : adapter.is_dhcp_dns
                      ? "Назначен роутером / ISP"
                      : "Пользовательский DNS"}
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-[16px] bg-surface-high/70 px-4 py-3 text-[12px] text-on-surface-variant">
            {overview?.adapter_error ||
              "Не удалось определить активный сетевой адаптер. Проверьте подключение и нажмите «Проверить сеть»."}
          </div>
        )}
      </section>

      {/* Block 2: Quick Ping & Jitter Test */}
      <section className="fo-surface bg-surface-container rounded-[24px] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              aria-hidden="true"
              className="w-8 h-8 rounded-[12px] bg-sticker-cyan-bg text-sticker-cyan-fg inline-flex items-center justify-center shrink-0"
            >
              <Activity size={16} strokeWidth={1.85} />
            </span>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-[14px] font-semibold text-on-surface leading-tight">
                  Быстрый тест пинга и джиттера
                </h2>
                {pingReport ? (
                  <span
                    className={[
                      "h-5 px-2.5 rounded-full text-[10px] font-semibold inline-flex items-center whitespace-nowrap",
                      isLocalTunReply || pingReport.has_warning
                        ? "bg-warn-container text-warn"
                        : "bg-ok-container text-ok",
                    ].join(" ")}
                  >
                    {isLocalTunReply
                      ? "Локальный ответ (<1 ms) — активен VPN/TUN"
                      : pingReport.has_warning
                        ? "Нестабильный канал"
                        : "Канал стабилен"}
                  </span>
                ) : null}
              </div>
              <p className="text-[12px] text-on-surface-variant">
                10 коротких ICMP-пакетов до 1.1.1.1 (Cloudflare) и 8.8.8.8
                (Google) в фоне
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onRunPingTest}
            disabled={pingBusy}
            className="h-9 px-4 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
          >
            {pingBusy ? (
              <>
                <Loader2
                  size={14}
                  strokeWidth={1.75}
                  className="animate-spin text-primary shrink-0"
                />
                <span>Замер пинга...</span>
              </>
            ) : (
              <>
                <Zap size={14} strokeWidth={1.75} className="text-primary shrink-0" />
                <span>Тест пинга</span>
              </>
            )}
          </button>
        </div>

        {pingError ? (
          <div className="bg-error-container text-on-error-container rounded-[16px] px-4 py-2.5 text-[12px] break-words">
            {pingError}
          </div>
        ) : null}

        {isLocalTunReply ? (
          <div className="bg-warn-container text-warn rounded-[16px] px-4 py-2.5 flex items-center gap-2 text-[12px]">
            <AlertTriangle size={14} strokeWidth={1.85} className="shrink-0" />
            <span>
              Отключите VPN для замера реального пинга провайдера
            </span>
          </div>
        ) : null}

        {pingReport ? (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-[16px] bg-surface-high/70 p-3.5 space-y-1">
                <div className="text-[11px] font-medium text-on-surface-variant">
                  Средний пинг
                </div>
                <div className="text-[22px] font-semibold tracking-[-0.015em] text-on-surface tabular-nums leading-none">
                  {formatMs(pingReport.avg_ms)}
                </div>
              </div>

              <div className="rounded-[16px] bg-surface-high/70 p-3.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-on-surface-variant">
                    Джиттер (разброс)
                  </span>
                  {pingReport.jitter_ms !== null && pingReport.jitter_ms > 15 ? (
                    <span className="px-2 py-0.5 rounded-full bg-warn-container text-warn text-[10px] font-semibold">
                      &gt; 15 ms
                    </span>
                  ) : null}
                </div>
                <div
                  className={[
                    "text-[22px] font-semibold tracking-[-0.015em] tabular-nums leading-none",
                    pingReport.jitter_ms !== null && pingReport.jitter_ms > 15
                      ? "text-warn"
                      : "text-on-surface",
                  ].join(" ")}
                >
                  {formatMs(pingReport.jitter_ms)}
                </div>
              </div>

              <div className="rounded-[16px] bg-surface-high/70 p-3.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-on-surface-variant">
                    Потери пакетов
                  </span>
                  {pingReport.loss_percent > 0 ? (
                    <span className="px-2 py-0.5 rounded-full bg-error-container text-on-error-container text-[10px] font-semibold">
                      Потери
                    </span>
                  ) : null}
                </div>
                <div
                  className={[
                    "text-[22px] font-semibold tracking-[-0.015em] tabular-nums leading-none",
                    pingReport.loss_percent > 0
                      ? "text-error"
                      : "text-ok",
                  ].join(" ")}
                >
                  {pingReport.loss_percent.toFixed(1)}%
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {pingReport.targets.map((target) => (
                <div
                  key={target.host}
                  className="rounded-[16px] bg-surface-low px-4 py-3 flex items-center justify-between gap-3 text-[12px]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-on-surface">
                        {target.label}
                      </span>
                      <span className="font-mono text-[11px] text-on-surface-variant">
                        {target.host}
                      </span>
                    </div>
                    <div className="text-[11px] text-on-surface-variant tabular-nums mt-0.5">
                      Ответов: {target.received}/{target.sent}
                      {target.min_ms !== null && target.max_ms !== null
                        ? ` · min ${target.min_ms.toFixed(0)} / max ${target.max_ms.toFixed(0)} ms`
                        : ""}
                    </div>
                  </div>
                  <div className="text-right tabular-nums shrink-0">
                    <div className="font-semibold text-on-surface">
                      {formatMs(target.avg_ms)}
                    </div>
                    <div
                      className={[
                        "text-[11px]",
                        target.warning ? "text-warn" : "text-on-surface-variant",
                      ].join(" ")}
                    >
                      Jitter {formatMs(target.jitter_ms)} · Потери{" "}
                      {target.loss_percent.toFixed(0)}%
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="rounded-[16px] bg-surface-high/50 px-4 py-3 text-[12px] text-on-surface-variant">
            Нажмите «Тест пинга», чтобы проверить задержку, джиттер и потерю
            пакетов до 1.1.1.1 и 8.8.8.8
          </div>
        )}
      </section>

      {/* Block 3: Safe Network Tweaks & Quick Maintenance */}
      <section className="fo-surface bg-surface-container rounded-[24px] overflow-hidden">
        <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3 border-b border-outline-variant/40">
          <div className="space-y-0.5">
            <h2 className="text-[14px] font-semibold text-on-surface">
              Безопасные сетевые твики
            </h2>
            <p className="text-[12px] text-on-surface-variant">
              Точечные оптимизации с просмотром PowerShell-кода, откатом и
              записью в Live Log
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRevertAllNetworkTweaks}
              disabled={
                revertingAllNetwork ||
                loading ||
                busyTweakIds.size > 0 ||
                revertableNetworkCount === 0
              }
              title="Откатить сетевые твики, применённые через ForceOpti, к состоянию baseline"
              className="h-8 px-3.5 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-40"
            >
              {revertingAllNetwork ? (
                <Loader2
                  size={13}
                  strokeWidth={1.75}
                  className="animate-spin text-primary shrink-0"
                />
              ) : (
                <RotateCcw
                  size={13}
                  strokeWidth={1.75}
                  className="text-on-surface-variant shrink-0"
                />
              )}
              <span>
                {revertingAllNetwork
                  ? "Откат сетевых..."
                  : revertableNetworkCount > 0
                    ? `Откатить сетевые (${revertableNetworkCount})`
                    : "Откатить сетевые"}
              </span>
            </button>
            <span className="h-6 px-2.5 rounded-full bg-ok-container text-ok text-[10px] font-semibold inline-flex items-center shrink-0">
              SAFE ONLY
            </span>
          </div>
        </div>

        <div className="divide-y divide-outline-variant/40">
          {tweaks.length === 0 ? (
            <div className="px-5 py-8 text-center text-[12px] text-on-surface-variant">
              {loading
                ? "Проверка статуса сетевых твиков..."
                : "Список сетевых твиков пока не загружен"}
            </div>
          ) : (
            tweaks.map((tweak) => {
              const isBusy = busyTweakIds.has(tweak.id);
              const isExpanded = expandedIds.has(tweak.id);
              return (
                <article key={tweak.id} className="min-w-0">
                  <div className="px-5 py-4 flex items-start justify-between gap-4 hover:bg-surface-high/40 transition-colors duration-150">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-[14px] font-medium text-on-surface leading-snug">
                          {tweak.title}
                        </h3>
                        <span className="h-5 px-2.5 rounded-full bg-ok-container text-ok text-[10px] font-semibold inline-flex items-center">
                          SAFE
                        </span>
                        <span
                          className={[
                            "h-5 px-2.5 rounded-full text-[10px] font-semibold inline-flex items-center",
                            tweak.verify_status === "VERIFIED"
                              ? "bg-ok-container text-ok"
                              : tweak.verify_status === "DRIFT"
                                ? "bg-error-container text-on-error-container"
                                : tweak.verify_status === "PRE_EXISTING"
                                  ? "bg-secondary-container text-on-secondary-container"
                                  : "bg-surface-high text-on-surface-variant",
                          ].join(" ")}
                        >
                          {tweak.verify_status === "PRE_EXISTING"
                            ? "PRE-EXISTING"
                            : tweak.verify_status}
                        </span>
                      </div>
                      <p className="text-[12px] text-on-surface-variant mt-1 leading-relaxed">
                        {tweak.description}
                      </p>
                      {tweak.status_error ? (
                        <p className="text-[11px] text-warn mt-1">
                          {tweak.status_error}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2 shrink-0 pt-0.5">
                      {tweak.enabled ? (
                        <button
                          type="button"
                          disabled={isBusy || loading || revertingAllNetwork}
                          onClick={() => onRevertNetworkTweak(tweak)}
                          title="Вернуть этот сетевой параметр к стандартному значению Windows"
                          className="h-8 px-3 rounded-full bg-surface-high hover:bg-surface-highest text-[11px] font-medium text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2
                              size={12}
                              strokeWidth={1.75}
                              className="animate-spin text-primary shrink-0"
                            />
                          ) : (
                            <RotateCcw
                              size={12}
                              strokeWidth={1.75}
                              className="text-on-surface-variant shrink-0"
                            />
                          )}
                          <span>Откатить</span>
                        </button>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => toggleCode(tweak.id)}
                        aria-expanded={isExpanded}
                        title="Показать PowerShell-команды применения и отката"
                        className={[
                          "h-8 px-3 rounded-full text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150",
                          isExpanded
                            ? "bg-secondary-container text-on-secondary-container"
                            : "bg-surface-high hover:bg-surface-highest text-on-surface-variant hover:text-on-surface",
                        ].join(" ")}
                      >
                        <Eye size={13} strokeWidth={1.75} />
                        <span>Preview</span>
                      </button>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={tweak.enabled}
                        aria-label={tweak.title}
                        disabled={isBusy || loading || revertingAllNetwork}
                        onClick={() => onToggleNetworkTweak(tweak)}
                        className={[
                          "relative w-12 h-7 rounded-full inline-flex items-center p-1 transition-colors duration-150 shrink-0 disabled:opacity-50",
                          tweak.enabled
                            ? "bg-primary justify-end"
                            : "bg-surface-highest justify-start",
                        ].join(" ")}
                      >
                        <span
                          className={[
                            "w-5 h-5 rounded-full flex items-center justify-center transition-colors duration-150",
                            tweak.enabled
                              ? "bg-on-primary text-primary"
                              : "bg-on-surface-variant text-surface",
                          ].join(" ")}
                        >
                          {isBusy ? (
                            <Loader2
                              size={11}
                              strokeWidth={2}
                              className="animate-spin"
                            />
                          ) : null}
                        </span>
                      </button>
                    </div>
                  </div>

                  {isExpanded ? (
                    <div className="px-5 pb-4 pt-1 bg-surface-low space-y-2.5">
                      {CODE_BLOCKS.map(({ key, label, fieldName }) => {
                        const code = tweak[key];
                        const copyId = `${tweak.id}:${key}`;
                        const isCopied = copiedKey === copyId;
                        return (
                          <div
                            key={key}
                            className="rounded-[14px] bg-surface-container p-3 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-on-surface-variant">
                                {label}{" "}
                                <span className="font-mono opacity-70">
                                  ({fieldName})
                                </span>
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleCopy(copyId, code)}
                                className="h-6 px-2.5 rounded-full bg-surface-high hover:bg-surface-highest text-[11px] text-on-surface-variant hover:text-on-surface inline-flex items-center gap-1 transition-colors duration-150"
                              >
                                {isCopied ? (
                                  <>
                                    <Check
                                      size={11}
                                      strokeWidth={2}
                                      className="text-ok"
                                    />
                                    <span className="text-ok">Скопировано</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy size={11} strokeWidth={1.75} />
                                    <span>Копировать</span>
                                  </>
                                )}
                              </button>
                            </div>
                            <pre className="font-mono text-[11px] text-on-surface whitespace-pre-wrap break-all leading-relaxed">
                              {code}
                            </pre>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </article>
              );
            })
          )}
        </div>
      </section>

      {/* Compact Quick Maintenance Row */}
      <section className="fo-surface bg-surface-container rounded-[24px] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="w-8 h-8 rounded-[12px] bg-sticker-sage-bg text-sticker-sage-fg inline-flex items-center justify-center shrink-0"
            >
              <Globe size={16} strokeWidth={1.85} />
            </span>
            <div>
              <h2 className="text-[14px] font-semibold text-on-surface leading-tight">
                Быстрое обслуживание
              </h2>
              <p className="text-[12px] text-on-surface-variant">
                Сброс DNS-кэша и переключение DNS активного адаптера с возвратом
                на Авто в 1 клик
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onFlushDns}
              disabled={flushDnsBusy}
              title="ipconfig /flushdns"
              className="h-9 px-4 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
            >
              {flushDnsBusy ? (
                <Loader2
                  size={13}
                  strokeWidth={1.75}
                  className="animate-spin text-primary shrink-0"
                />
              ) : (
                <RefreshCw
                  size={13}
                  strokeWidth={1.75}
                  className="text-on-surface-variant shrink-0"
                />
              )}
              <span>Сбросить DNS-кэш</span>
            </button>

            <div
              role="group"
              aria-label="Переключатель DNS активного адаптера"
              className="rounded-full bg-surface-high p-1 inline-flex flex-wrap items-center gap-0.5 shrink-0"
            >
              {DNS_PRESETS.map((preset) => {
                const isSelected = activeDnsPreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={dnsPresetBusy || loading}
                    aria-pressed={isSelected}
                    title={preset.sublabel}
                    onClick={() => onSelectDnsPreset(preset.id)}
                    className={[
                      "h-7 px-3 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50",
                      isSelected
                        ? "bg-primary text-on-primary font-semibold"
                        : "text-on-surface-variant hover:text-on-surface hover:bg-surface-highest/70",
                    ].join(" ")}
                  >
                    {preset.label}
                  </button>
                );
              })}
              {dnsPresetBusy ? (
                <Loader2
                  size={13}
                  strokeWidth={1.75}
                  className="animate-spin text-primary mx-1.5 shrink-0"
                />
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] bg-surface-low px-3.5 py-2 text-[11px]">
          <code className="font-mono text-on-surface-variant break-all min-w-0 flex-1">
            {dnsCmdPreview}
          </code>
          {flushDnsStatus ? (
            <span
              className={[
                "font-mono shrink-0",
                flushDnsStatus.success ? "text-ok" : "text-error",
              ].join(" ")}
            >
              {flushDnsStatus.text}
            </span>
          ) : null}
        </div>
      </section>
    </div>
  );
}
