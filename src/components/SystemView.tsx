import { useEffect, useRef, useState } from "react";
import {
  Check,
  CircuitBoard,
  Copy,
  Cpu,
  Gauge,
  HardDrive,
  Laptop,
  MemoryStick,
  Monitor,
  RefreshCw,
} from "lucide-react";
import type {
  DiagnosticStatus,
  HardwareSpecs,
  SystemDiagnostics,
} from "../types/contract";

export interface SystemViewProps {
  specs: HardwareSpecs | null;
  specsLoading: boolean;
  specsError: string | null;
  onRefreshSpecs: () => void;
  diagnostics: SystemDiagnostics | null;
  diagnosticsLoading: boolean;
  diagnosticsError: string | null;
  onRunDiagnostics: () => void;
}

function diagnosticStatusLabel(status: DiagnosticStatus): string {
  switch (status) {
    case "ok":
      return "ОК";
    case "warn":
      return "Есть запас";
    case "na":
      return "Н/Д";
  }
}

function diagnosticStatusClass(status: DiagnosticStatus): string {
  switch (status) {
    case "ok":
      return "bg-ok-container text-ok";
    case "warn":
      return "bg-warn-container text-warn";
    case "na":
      return "bg-surface-highest text-on-surface-variant";
  }
}

function GpuCardIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <circle cx="9" cy="12" r="2.5" />
      <circle cx="16" cy="12" r="2.5" />
      <path d="M7 18v2M12 18v2M17 18v2" />
    </svg>
  );
}

function formatSpecsMarkdown(specs: HardwareSpecs): string {
  const gpuLines = specs.gpus
    .map(
      (g) =>
        `- **GPU:** ${g.name} (${g.vram_gb.toFixed(1)} GB, Driver ${g.driver_version})`
    )
    .join("\n");
  const diskLines = specs.disks
    .map(
      (d) =>
        `- **Disk (${d.media_type}):** ${d.model} — ${d.total_gb.toFixed(0)} GB (free ${d.free_gb.toFixed(1)} GB, ${d.drive_letters})`
    )
    .join("\n");
  const monLines = specs.monitors
    .map(
      (m) =>
        `- **Monitor:** ${m.name} (${m.width}x${m.height} @ ${m.refresh_hz} Hz)`
    )
    .join("\n");

  return [
    `### ForceOpti System Specs (${specs.device_type})`,
    `- **OS:** ${specs.os.caption} ${specs.os.display_version} (Build ${specs.os.build_number})`,
    `- **CPU:** ${specs.cpu.name} (${specs.cpu.physical_cores}C/${specs.cpu.logical_threads}T, ${specs.cpu.base_clock_mhz} MHz)`,
    gpuLines,
    `- **RAM:** ${specs.ram.total_gb.toFixed(1)} GB ${specs.ram.ddr_type} @ ${specs.ram.speed_mts} MT/s (${specs.ram.channels_label}, ${specs.ram.slots_used}/${specs.ram.slots_total} slots)`,
    `- **Board / BIOS:** ${specs.board.manufacturer} ${specs.board.product} (BIOS ${specs.board.bios_version}, ${specs.board.bios_date})`,
    diskLines,
    monLines,
  ]
    .filter(Boolean)
    .join("\n");
}

export function SystemView({
  specs,
  specsLoading,
  specsError,
  onRefreshSpecs,
  diagnostics,
  diagnosticsLoading,
  diagnosticsError,
  onRunDiagnostics,
}: SystemViewProps) {
  const [copiedSpecs, setCopiedSpecs] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopySpecs = async () => {
    if (!specs) return;
    try {
      await navigator.clipboard?.writeText(formatSpecsMarkdown(specs));
      setCopiedSpecs(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedSpecs(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      // clipboard API unavailable
    }
  };

  return (
    <div className="p-5 space-y-4 max-w-[1440px] mx-auto">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-on-surface leading-tight">
              Паспорт системы
            </h1>
            {specs ? (
              <span className="h-6 px-3 rounded-full bg-secondary-container text-on-secondary-container text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
                <Laptop size={12} strokeWidth={1.75} />
                <span>{specs.device_type}</span>
                {specs.on_battery ? (
                  <span className="text-warn">· Battery</span>
                ) : null}
              </span>
            ) : null}
            {specs ? (
              <span className="text-[12px] tabular-nums text-on-surface-variant">
                {specs.os.caption} {specs.os.display_version} ({specs.os.build_number})
              </span>
            ) : null}
          </div>
          <p className="text-[13px] text-on-surface-variant">
            Конфигурация оборудования и окружения Windows
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={!specs}
            onClick={() => void handleCopySpecs()}
            className="h-9 px-4 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-40"
          >
            {copiedSpecs ? (
              <Check size={14} strokeWidth={1.75} className="text-ok" />
            ) : (
              <Copy
                size={14}
                strokeWidth={1.75}
                className="text-on-surface-variant"
              />
            )}
            <span>{copiedSpecs ? "Скопировано" : "Copy Specs"}</span>
          </button>

          <button
            type="button"
            onClick={onRefreshSpecs}
            disabled={specsLoading}
            className="h-9 px-4 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
          >
            <RefreshCw
              size={14}
              strokeWidth={1.75}
              className={
                specsLoading
                  ? "animate-spin text-primary"
                  : "text-on-surface-variant"
              }
            />
            <span>Обновить</span>
          </button>
        </div>
      </header>

      {specsError ? (
        <div className="bg-error-container text-on-error-container rounded-[16px] px-4 py-3 flex items-start gap-2 text-[12px]">
          <span className="break-words">{specsError}</span>
        </div>
      ) : null}

      {specsLoading && !specs ? (
        <div className="bg-surface-container rounded-[24px] px-4 py-12 text-center text-[13px] text-on-surface-variant">
          Сбор конфигурации оборудования...
        </div>
      ) : specs ? (
        <section className="grid grid-cols-12 gap-4">
          <div className="fo-surface col-span-6 bg-surface-container rounded-[24px] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2.5 text-[13px] font-medium text-on-surface">
                <span
                  aria-hidden="true"
                  className="w-8 h-8 rounded-[12px] bg-sticker-indigo-bg text-sticker-indigo-fg inline-flex items-center justify-center shrink-0"
                >
                  <Cpu size={16} strokeWidth={1.85} />
                </span>
                <span>Процессор</span>
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-secondary-container text-on-secondary-container tabular-nums text-[11px] font-medium">
                {specs.cpu.physical_cores}C / {specs.cpu.logical_threads}T ·{" "}
                {specs.cpu.base_clock_mhz} MHz
              </span>
            </div>
            <div className="text-[14px] font-semibold text-on-surface break-words">
              {specs.cpu.name}
            </div>
          </div>

          <div className="fo-surface col-span-6 bg-surface-container rounded-[24px] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2.5 text-[13px] font-medium text-on-surface">
                <span
                  aria-hidden="true"
                  className="w-8 h-8 rounded-[12px] bg-sticker-violet-bg text-sticker-violet-fg inline-flex items-center justify-center shrink-0"
                >
                  <MemoryStick size={16} strokeWidth={1.85} />
                </span>
                <span>Оперативная память</span>
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-secondary-container text-on-secondary-container tabular-nums text-[11px] font-medium">
                {specs.ram.total_gb.toFixed(1)} GB {specs.ram.ddr_type} ·{" "}
                {specs.ram.speed_mts > 0 ? `${specs.ram.speed_mts} MT/s` : "—"}
              </span>
            </div>
            <div className="tabular-nums text-[14px] font-semibold text-on-surface">
              {specs.ram.channels_label} · Слоты: {specs.ram.slots_used} /{" "}
              {specs.ram.slots_total}
            </div>
          </div>

          <div className="fo-surface col-span-6 bg-surface-container rounded-[24px] p-5 space-y-3">
            <div className="inline-flex items-center gap-2.5 text-[13px] font-medium text-on-surface">
              <span
                aria-hidden="true"
                className="w-8 h-8 rounded-[12px] bg-sticker-amber-bg text-sticker-amber-fg inline-flex items-center justify-center shrink-0"
              >
                <GpuCardIcon />
              </span>
              <span>Видеоадаптеры</span>
            </div>
            <div className="space-y-2.5">
              {specs.gpus.map((gpu, idx) => (
                <div
                  key={`${gpu.name}-${idx}`}
                  className="flex items-baseline justify-between gap-3 rounded-[16px] bg-surface-high/60 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-on-surface truncate">
                      {gpu.name}
                    </div>
                    <div className="text-[11px] tabular-nums text-on-surface-variant">
                      Driver {gpu.driver_version} · {gpu.vram_source}
                    </div>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full bg-primary-container text-on-primary-container tabular-nums text-[11px] font-medium shrink-0">
                    {gpu.vram_gb.toFixed(1)} GB VRAM
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="fo-surface col-span-6 bg-surface-container rounded-[24px] p-5 space-y-3">
            <div className="inline-flex items-center gap-2.5 text-[13px] font-medium text-on-surface">
              <span
                aria-hidden="true"
                className="w-8 h-8 rounded-[12px] bg-sticker-cyan-bg text-sticker-cyan-fg inline-flex items-center justify-center shrink-0"
              >
                <CircuitBoard size={16} strokeWidth={1.85} />
              </span>
              <span>Плата, BIOS и дисплей</span>
            </div>
            <div className="rounded-[16px] bg-surface-high/60 px-3.5 py-2.5 space-y-1">
              <div className="text-[13px] font-semibold text-on-surface truncate">
                {specs.board.manufacturer} {specs.board.product}
              </div>
              <div className="text-[11px] tabular-nums text-on-surface-variant">
                BIOS {specs.board.bios_version} ({specs.board.bios_date})
              </div>
            </div>
            <div className="space-y-1.5">
              {specs.monitors.map((mon, idx) => (
                <div
                  key={`${mon.name}-${idx}`}
                  className="flex items-center justify-between gap-2 tabular-nums text-[12px] px-1"
                >
                  <span className="inline-flex items-center gap-1.5 text-on-surface-variant truncate">
                    <Monitor
                      size={13}
                      strokeWidth={1.75}
                      className="text-primary shrink-0"
                    />
                    <span className="truncate">{mon.name}</span>
                  </span>
                  <span className="text-on-surface font-medium shrink-0">
                    {mon.width}×{mon.height} @ {mon.refresh_hz} Hz
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="fo-surface col-span-12 bg-surface-container rounded-[24px] p-5 space-y-3">
            <div className="inline-flex items-center gap-2.5 text-[13px] font-medium text-on-surface">
              <span
                aria-hidden="true"
                className="w-8 h-8 rounded-[12px] bg-sticker-sage-bg text-sticker-sage-fg inline-flex items-center justify-center shrink-0"
              >
                <HardDrive size={16} strokeWidth={1.85} />
              </span>
              <span>Накопители</span>
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-3">
              {specs.disks.map((disk, idx) => (
                <div
                  key={`${disk.model}-${idx}`}
                  className="rounded-[16px] bg-surface-high/70 p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-primary-container text-on-primary-container text-[10px] font-semibold">
                      {disk.media_type}
                    </span>
                    <span className="text-[11px] font-medium text-on-surface-variant">
                      {disk.drive_letters}
                    </span>
                  </div>
                  <div className="text-[13px] font-semibold text-on-surface truncate">
                    {disk.model}
                  </div>
                  <div className="tabular-nums text-[11px] text-on-surface-variant">
                    {disk.total_gb.toFixed(0)} GB · свободно{" "}
                    {disk.free_gb.toFixed(1)} GB
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      <section className="fo-surface bg-surface-container rounded-[24px] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-2.5 text-[14px] font-semibold text-on-surface">
              <span
                aria-hidden="true"
                className="w-8 h-8 rounded-[12px] bg-sticker-amber-bg text-sticker-amber-fg inline-flex items-center justify-center shrink-0"
              >
                <Gauge size={16} strokeWidth={1.85} />
              </span>
              <span>Диагностика тормозов</span>
            </span>
            <span className="text-[12px] text-on-surface-variant">
              Только чтение · без изменений в системе
            </span>
            {diagnostics ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="h-6 px-2.5 rounded-full bg-ok-container text-ok text-[11px] font-medium tabular-nums inline-flex items-center">
                  ОК: {diagnostics.ok_count}
                </span>
                <span className="h-6 px-2.5 rounded-full bg-warn-container text-warn text-[11px] font-medium tabular-nums inline-flex items-center">
                  Есть запас: {diagnostics.warn_count}
                </span>
                <span className="h-6 px-2.5 rounded-full bg-surface-high text-on-surface-variant text-[11px] font-medium tabular-nums inline-flex items-center">
                  Н/Д: {diagnostics.na_count}
                </span>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={onRunDiagnostics}
            disabled={diagnosticsLoading}
            className="h-8 px-3.5 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
          >
            <RefreshCw
              size={13}
              strokeWidth={1.75}
              className={
                diagnosticsLoading
                  ? "animate-spin text-primary"
                  : "text-on-surface-variant"
              }
            />
            <span>Пересканировать</span>
          </button>
        </div>

        {diagnosticsError ? (
          <div className="bg-error-container text-on-error-container rounded-[16px] px-4 py-3 text-[12px] break-words">
            {diagnosticsError}
          </div>
        ) : null}

        {diagnosticsLoading && !diagnostics ? (
          <div className="rounded-[16px] bg-surface-high/50 px-4 py-8 text-center text-[12px] text-on-surface-variant">
            Проверка скрытых ограничителей производительности...
          </div>
        ) : diagnostics ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {diagnostics.items.map((item) => (
              <div
                key={item.id}
                className="rounded-[16px] bg-surface-high/60 p-3.5 flex flex-col justify-between gap-2"
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[13px] font-semibold text-on-surface leading-snug">
                      {item.title}
                    </span>
                    <span
                      className={[
                        "px-2.5 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap shrink-0",
                        diagnosticStatusClass(item.status),
                      ].join(" ")}
                    >
                      {diagnosticStatusLabel(item.status)}
                    </span>
                  </div>

                  <div className="text-[12px] font-medium tabular-nums text-on-surface break-words">
                    {item.current_value}
                  </div>

                  <p className="text-[11px] leading-snug text-on-surface-variant">
                    {item.summary_ru}
                  </p>
                </div>

                {item.where_to_fix && item.status !== "ok" ? (
                  <div className="pt-1 text-[11px] text-on-surface-variant border-t border-outline-variant/40">
                    Где править:{" "}
                    <span className="text-on-surface font-medium">
                      {item.where_to_fix}
                    </span>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </section>
    </div>
  );
}
