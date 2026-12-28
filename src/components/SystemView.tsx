import { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Cpu,
  HardDrive,
  Laptop,
  Monitor,
  RefreshCw,
} from "lucide-react";
import type { HardwareSpecs } from "../types/contract";

export interface SystemViewProps {
  specs: HardwareSpecs | null;
  specsLoading: boolean;
  specsError: string | null;
  onRefreshSpecs: () => void;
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
            <h1 className="text-[20px] font-semibold text-on-surface leading-tight">
              Паспорт системы
            </h1>
            {specs ? (
              <span className="h-6 px-3 rounded-full bg-secondary-container text-on-secondary-container font-mono text-[11px] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
                <Laptop size={12} strokeWidth={1.75} />
                <span>{specs.device_type}</span>
                {specs.on_battery ? (
                  <span className="text-warn">· Battery</span>
                ) : null}
              </span>
            ) : null}
            {specs ? (
              <span className="font-mono text-[12px] text-on-surface-variant">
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
              <Copy size={14} strokeWidth={1.75} className="text-on-surface-variant" />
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
          <span className="font-mono break-words">{specsError}</span>
        </div>
      ) : null}

      {specsLoading && !specs ? (
        <div className="bg-surface-container rounded-[24px] px-4 py-12 text-center font-mono text-[12px] text-on-surface-variant">
          Сбор конфигурации оборудования...
        </div>
      ) : specs ? (
        <section className="grid grid-cols-12 gap-4">
          <div className="col-span-6 bg-surface-container rounded-[24px] p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-[12px] font-medium text-on-surface-variant">
                <Cpu size={14} strokeWidth={1.75} className="text-primary" />
                <span>Процессор</span>
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-secondary-container text-on-secondary-container font-mono tabular-nums text-[11px]">
                {specs.cpu.physical_cores}C / {specs.cpu.logical_threads}T ·{" "}
                {specs.cpu.base_clock_mhz} MHz
              </span>
            </div>
            <div className="font-mono text-[13px] font-medium text-on-surface break-words">
              {specs.cpu.name}
            </div>
          </div>

          <div className="col-span-6 bg-surface-container rounded-[24px] p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-on-surface-variant">
                Оперативная память
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-secondary-container text-on-secondary-container font-mono tabular-nums text-[11px]">
                {specs.ram.total_gb.toFixed(1)} GB {specs.ram.ddr_type} ·{" "}
                {specs.ram.speed_mts > 0 ? `${specs.ram.speed_mts} MT/s` : "—"}
              </span>
            </div>
            <div className="font-mono tabular-nums text-[13px] text-on-surface">
              {specs.ram.channels_label} · Слоты: {specs.ram.slots_used} /{" "}
              {specs.ram.slots_total}
            </div>
          </div>

          <div className="col-span-6 bg-surface-container rounded-[24px] p-5 space-y-3">
            <div className="text-[12px] font-medium text-on-surface-variant">
              Видеоадаптеры
            </div>
            <div className="space-y-2.5">
              {specs.gpus.map((gpu, idx) => (
                <div
                  key={`${gpu.name}-${idx}`}
                  className="flex items-baseline justify-between gap-3 rounded-[16px] bg-surface-high/60 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-[12px] font-medium text-on-surface truncate">
                      {gpu.name}
                    </div>
                    <div className="font-mono text-[11px] text-on-surface-variant">
                      Driver {gpu.driver_version} · {gpu.vram_source}
                    </div>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full bg-primary-container text-on-primary-container font-mono tabular-nums text-[11px] shrink-0">
                    {gpu.vram_gb.toFixed(1)} GB VRAM
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="col-span-6 bg-surface-container rounded-[24px] p-5 space-y-3">
            <div className="text-[12px] font-medium text-on-surface-variant">
              Плата, BIOS и дисплей
            </div>
            <div className="rounded-[16px] bg-surface-high/60 px-3.5 py-2.5 space-y-1">
              <div className="font-mono text-[12px] font-medium text-on-surface truncate">
                {specs.board.manufacturer} {specs.board.product}
              </div>
              <div className="font-mono text-[11px] text-on-surface-variant">
                BIOS {specs.board.bios_version} ({specs.board.bios_date})
              </div>
            </div>
            <div className="space-y-1.5">
              {specs.monitors.map((mon, idx) => (
                <div
                  key={`${mon.name}-${idx}`}
                  className="flex items-center justify-between gap-2 font-mono tabular-nums text-[12px] px-1"
                >
                  <span className="inline-flex items-center gap-1.5 text-on-surface-variant truncate">
                    <Monitor
                      size={13}
                      strokeWidth={1.75}
                      className="text-primary shrink-0"
                    />
                    <span className="truncate">{mon.name}</span>
                  </span>
                  <span className="text-on-surface shrink-0">
                    {mon.width}×{mon.height} @ {mon.refresh_hz} Hz
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="col-span-12 bg-surface-container rounded-[24px] p-5 space-y-3">
            <div className="inline-flex items-center gap-2 text-[12px] font-medium text-on-surface-variant">
              <HardDrive size={14} strokeWidth={1.75} className="text-primary" />
              <span>Накопители</span>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {specs.disks.map((disk, idx) => (
                <div
                  key={`${disk.model}-${idx}`}
                  className="rounded-[16px] bg-surface-high/70 p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-primary-container text-on-primary-container font-mono text-[10px]">
                      {disk.media_type}
                    </span>
                    <span className="font-mono text-[11px] text-on-surface-variant">
                      {disk.drive_letters}
                    </span>
                  </div>
                  <div className="font-mono text-[12px] font-medium text-on-surface truncate">
                    {disk.model}
                  </div>
                  <div className="font-mono tabular-nums text-[11px] text-on-surface-variant">
                    {disk.total_gb.toFixed(0)} GB · свободно{" "}
                    {disk.free_gb.toFixed(1)} GB
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
