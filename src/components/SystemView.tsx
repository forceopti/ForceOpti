import { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Cpu,
  HardDrive,
  Laptop,
  Loader2,
  Monitor,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Zap,
} from "lucide-react";
import type {
  AiPowerPlanProposal,
  HardwareSpecs,
  PowerPlanGoal,
  PowerPlanState,
} from "../types/contract";

export interface SystemViewProps {
  specs: HardwareSpecs | null;
  specsLoading: boolean;
  specsError: string | null;
  onRefreshSpecs: () => void;
  powerPlanState: PowerPlanState | null;
  powerPlanProposal: AiPowerPlanProposal | null;
  powerPlanBusy: boolean;
  powerPlanError: string | null;
  onProposePowerPlan: (goal: PowerPlanGoal, comment: string) => void;
  onApplyPowerPlan: (proposal: AiPowerPlanProposal) => void;
  onRevertPowerPlan: () => void;
  onDiscardProposal: () => void;
}

const GOALS: { id: PowerPlanGoal; label: string; hint: string }[] = [
  {
    id: "esports",
    label: "Esports / Low Latency",
    hint: "Минимальные задержки CPU, USB и PCIe без энергосбережения",
  },
  {
    id: "balanced_gaming",
    label: "Balanced Gaming",
    hint: "Высокая производительность в играх без лишнего нагрева в простое",
  },
  {
    id: "quiet_cool",
    label: "Quiet / Cool",
    hint: "Снижение шума кулеров и температур под нагрузкой",
  },
  {
    id: "battery_saver",
    label: "Battery Saver",
    hint: "Максимальная автономность при работе от аккумулятора",
  },
];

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
    .map((m) => `- **Monitor:** ${m.name} (${m.width}x${m.height} @ ${m.refresh_hz} Hz)`)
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
  powerPlanState,
  powerPlanProposal,
  powerPlanBusy,
  powerPlanError,
  onProposePowerPlan,
  onApplyPowerPlan,
  onRevertPowerPlan,
  onDiscardProposal,
}: SystemViewProps) {
  const [copiedSpecs, setCopiedSpecs] = useState(false);
  const [goal, setGoal] = useState<PowerPlanGoal>("esports");
  const [comment, setComment] = useState("");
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
    <div className="p-6 space-y-5 max-w-[1440px]">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-[22px] font-medium text-[#EDEDED] tracking-[-0.02em] leading-tight">
              System Specs
            </h1>
            {specs ? (
              <span className="h-5 px-2 rounded-[4px] border border-[#222226] bg-[#111113] font-mono text-[11px] text-[#EDEDED] inline-flex items-center gap-1.5">
                <Laptop size={12} strokeWidth={1.5} className="text-[#A1A1AA]" />
                <span>{specs.device_type}</span>
                {specs.on_battery ? (
                  <span className="text-[#F59E0B]">· BATTERY</span>
                ) : null}
              </span>
            ) : null}
            {specs ? (
              <span className="font-mono text-[12px] text-[#71717A]">
                {specs.os.caption} {specs.os.display_version} ({specs.os.build_number})
              </span>
            ) : null}
          </div>
          <p className="text-[13px] text-[#A1A1AA]">
            Паспорт оборудования и конструктор схемы электропитания под ваше железо
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!specs}
            onClick={() => void handleCopySpecs()}
            className="h-8 px-3 rounded-[6px] border border-[#222226] bg-[#111113] hover:bg-[#18181B] hover:border-[#303036] text-[12px] font-medium text-[#EDEDED] inline-flex items-center gap-2 transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-40"
          >
            {copiedSpecs ? (
              <Check size={14} strokeWidth={1.5} className="text-[#4CC38A]" />
            ) : (
              <Copy size={14} strokeWidth={1.5} className="text-[#A1A1AA]" />
            )}
            <span>{copiedSpecs ? "Скопировано" : "Copy Specs"}</span>
          </button>

          <button
            type="button"
            onClick={onRefreshSpecs}
            disabled={specsLoading}
            className="h-8 px-3 rounded-[6px] border border-[#222226] bg-[#111113] hover:bg-[#18181B] hover:border-[#303036] text-[12px] font-medium text-[#EDEDED] inline-flex items-center gap-2 transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-50"
          >
            <RefreshCw
              size={14}
              strokeWidth={1.5}
              className={
                specsLoading
                  ? "animate-spin text-[#B8FF00]"
                  : "text-[#A1A1AA]"
              }
            />
            <span>Обновить</span>
          </button>
        </div>
      </header>

      {specsError ? (
        <div className="border border-[#222226] bg-[#111113] rounded-[6px] px-3 py-2.5 flex items-start gap-2 text-[12px] text-[#E5484D]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#E5484D] shrink-0 mt-[5px]" />
          <span className="font-mono break-words">{specsError}</span>
        </div>
      ) : null}

      {specsLoading && !specs ? (
        <div className="fo-surface fo-card bg-[#111113] border border-[#222226] rounded-[8px] px-4 py-10 text-center font-mono text-[12px] text-[#71717A]">
          Сбор конфигурации оборудования...
        </div>
      ) : specs ? (
        <section className="grid grid-cols-12 gap-3">
          <div className="fo-surface fo-card col-span-6 bg-[#111113] border border-[#222226] rounded-[8px] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-[12px] text-[#A1A1AA]">
                <Cpu size={14} strokeWidth={1.5} className="text-[#71717A]" />
                <span>Процессор</span>
              </span>
              <span className="font-mono tabular-nums text-[12px] text-[#B8FF00]">
                {specs.cpu.physical_cores}C / {specs.cpu.logical_threads}T ·{" "}
                {specs.cpu.base_clock_mhz} MHz
              </span>
            </div>
            <div className="font-mono text-[13px] text-[#EDEDED] break-words">
              {specs.cpu.name}
            </div>
          </div>

          <div className="fo-surface fo-card col-span-6 bg-[#111113] border border-[#222226] rounded-[8px] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-[#A1A1AA]">
                Оперативная память
              </span>
              <span className="font-mono tabular-nums text-[12px] text-[#EDEDED]">
                {specs.ram.total_gb.toFixed(1)} GB {specs.ram.ddr_type} ·{" "}
                {specs.ram.speed_mts > 0 ? `${specs.ram.speed_mts} MT/s` : "—"}
              </span>
            </div>
            <div className="font-mono tabular-nums text-[12px] text-[#A1A1AA]">
              {specs.ram.channels_label} · Слоты: {specs.ram.slots_used} /{" "}
              {specs.ram.slots_total}
            </div>
          </div>

          <div className="fo-surface fo-card col-span-6 bg-[#111113] border border-[#222226] rounded-[8px] p-4 space-y-2">
            <div className="text-[12px] text-[#A1A1AA]">Видеоадаптеры</div>
            <div className="space-y-2">
              {specs.gpus.map((gpu, idx) => (
                <div
                  key={`${gpu.name}-${idx}`}
                  className="flex items-baseline justify-between gap-3 border-t border-[#222226] first:border-t-0 pt-2 first:pt-0"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-[12px] text-[#EDEDED] truncate">
                      {gpu.name}
                    </div>
                    <div className="font-mono text-[11px] text-[#71717A]">
                      Driver {gpu.driver_version} · {gpu.vram_source}
                    </div>
                  </div>
                  <span className="font-mono tabular-nums text-[12px] text-[#B8FF00] shrink-0">
                    {gpu.vram_gb.toFixed(1)} GB VRAM
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="fo-surface fo-card col-span-6 bg-[#111113] border border-[#222226] rounded-[8px] p-4 space-y-2">
            <div className="text-[12px] text-[#A1A1AA]">
              Плата, BIOS и дисплей
            </div>
            <div className="font-mono text-[12px] text-[#EDEDED] truncate">
              {specs.board.manufacturer} {specs.board.product}
            </div>
            <div className="font-mono text-[11px] text-[#71717A]">
              BIOS {specs.board.bios_version} ({specs.board.bios_date})
            </div>
            <div className="border-t border-[#222226] pt-2 space-y-1">
              {specs.monitors.map((mon, idx) => (
                <div
                  key={`${mon.name}-${idx}`}
                  className="flex items-center justify-between gap-2 font-mono tabular-nums text-[12px]"
                >
                  <span className="inline-flex items-center gap-1.5 text-[#A1A1AA] truncate">
                    <Monitor size={13} strokeWidth={1.5} className="text-[#71717A] shrink-0" />
                    <span className="truncate">{mon.name}</span>
                  </span>
                  <span className="text-[#EDEDED] shrink-0">
                    {mon.width}×{mon.height} @ {mon.refresh_hz} Hz
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="fo-surface fo-card col-span-12 bg-[#111113] border border-[#222226] rounded-[8px] p-4 space-y-2.5">
            <div className="inline-flex items-center gap-2 text-[12px] text-[#A1A1AA]">
              <HardDrive size={14} strokeWidth={1.5} className="text-[#71717A]" />
              <span>Накопители</span>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {specs.disks.map((disk, idx) => (
                <div
                  key={`${disk.model}-${idx}`}
                  className="rounded-[6px] border border-[#222226] bg-[#09090B] p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-[#B8FF00]">
                      {disk.media_type}
                    </span>
                    <span className="font-mono text-[11px] text-[#71717A]">
                      {disk.drive_letters}
                    </span>
                  </div>
                  <div className="font-mono text-[12px] text-[#EDEDED] truncate">
                    {disk.model}
                  </div>
                  <div className="font-mono tabular-nums text-[11px] text-[#A1A1AA]">
                    {disk.total_gb.toFixed(0)} GB · свободно{" "}
                    {disk.free_gb.toFixed(1)} GB
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      <section className="fo-surface fo-card bg-[#111113] border border-[#222226] rounded-[8px] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2">
              <Zap size={15} strokeWidth={1.5} className="text-[#B8FF00]" />
              <h2 className="text-[15px] font-medium text-[#EDEDED]">
                AI Power Plan
              </h2>
            </div>
            <p className="text-[12px] text-[#A1A1AA]">
              ИИ подбирает безопасные параметры powercfg (в рамках строгого
              allowlist) под ваше железо и клонирует текущую схему
            </p>
          </div>

          {powerPlanState ? (
            <div className="flex items-center gap-2">
              <span className="h-7 px-2.5 rounded-[6px] border border-[#222226] bg-[#09090B] font-mono text-[11px] text-[#4CC38A] inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#4CC38A]" />
                {powerPlanState.plan_name}
              </span>
              <button
                type="button"
                disabled={powerPlanBusy}
                onClick={onRevertPowerPlan}
                className="h-7 px-2.5 rounded-[6px] border border-[#303036] bg-[#18181B] hover:bg-[#222226] text-[12px] font-medium text-[#EDEDED] inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <RotateCcw size={13} strokeWidth={1.5} className="text-[#A1A1AA]" />
                <span>Откатить схему</span>
              </button>
            </div>
          ) : null}
        </div>

        <div className="grid grid-cols-4 gap-2">
          {GOALS.map((g) => {
            const active = goal === g.id;
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => setGoal(g.id)}
                disabled={powerPlanBusy}
                className={[
                  "rounded-[6px] border p-3 text-left flex flex-col gap-1 transition-[background-color,border-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
                  active
                    ? "border-[#B8FF00] bg-[#18181B]"
                    : "border-[#222226] bg-[#09090B] hover:border-[#303036]",
                ].join(" ")}
              >
                <span className="font-mono text-[12px] font-medium text-[#EDEDED]">
                  {g.label}
                </span>
                <span className="text-[11px] text-[#A1A1AA] leading-snug">
                  {g.hint}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Комментарий для ИИ (например: играю в CS2, важен тихий кулер ночью)"
            disabled={powerPlanBusy}
            className="h-8 flex-1 min-w-[260px] rounded-[6px] border border-[#222226] bg-[#09090B] px-3 text-[12px] text-[#EDEDED] placeholder:text-[#71717A] focus:border-[#B8FF00] focus:outline-none"
          />

          <button
            type="button"
            disabled={powerPlanBusy}
            onClick={() => onProposePowerPlan(goal, comment)}
            className="h-8 px-3.5 rounded-[6px] bg-[#B8FF00] text-[#09090B] hover:bg-[#c8ff33] text-[12px] font-medium inline-flex items-center gap-2 transition-[background-color,transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-50"
          >
            {powerPlanBusy ? (
              <>
                <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                <span>Подбор схемы...</span>
              </>
            ) : (
              <>
                <Sparkles size={14} strokeWidth={1.5} />
                <span>Сгенерировать схему (AI)</span>
              </>
            )}
          </button>
        </div>

        {powerPlanError ? (
          <div className="border border-[#222226] bg-[#09090B] rounded-[6px] px-3 py-2 flex items-start gap-2 text-[12px] text-[#E5484D]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#E5484D] shrink-0 mt-[5px]" />
            <span className="font-mono break-words">{powerPlanError}</span>
          </div>
        ) : null}

        {powerPlanProposal ? (() => {
          const totalCount = powerPlanProposal.changes.length;
          const changedCount = powerPlanProposal.changes.filter(
            (ch) => ch.current_value === null || ch.current_value !== ch.proposed_value,
          ).length;
          return (
          <div className="border border-[#222226] bg-[#09090B] rounded-[8px] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#222226] flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-mono text-[13px] font-medium text-[#B8FF00]">
                    {powerPlanProposal.plan_name}
                  </span>
                  <span className="px-2 py-0.5 rounded-[4px] border border-[#222226] bg-[#111113] font-mono text-[11px] tabular-nums text-[#A1A1AA]">
                    Изменений: {changedCount} из {totalCount}
                  </span>
                </div>
                <div className="text-[12px] text-[#A1A1AA] mt-0.5">
                  {powerPlanProposal.summary_ru}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={powerPlanBusy}
                  onClick={onDiscardProposal}
                  className="h-7 px-3 rounded-[6px] border border-[#222226] bg-[#111113] hover:bg-[#18181B] text-[12px] text-[#A1A1AA] hover:text-[#EDEDED]"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  disabled={powerPlanBusy}
                  onClick={() => onApplyPowerPlan(powerPlanProposal)}
                  className="h-7 px-3 rounded-[6px] bg-[#B8FF00] text-[#09090B] hover:bg-[#c8ff33] text-[12px] font-medium"
                >
                  Применить схему
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#222226] text-[11px] font-mono text-[#71717A]">
                    <th className="px-4 py-2 font-medium">Параметр</th>
                    <th className="px-3 py-2 font-medium">
                      Текущее → Предлагаемое
                    </th>
                    <th className="px-4 py-2 font-medium">
                      Зачем под ваше железо
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#222226] text-[12px]">
                  {powerPlanProposal.changes.map((ch) => {
                    const isUnchanged =
                      ch.current_value !== null &&
                      ch.current_value === ch.proposed_value;
                    return (
                    <tr key={ch.key} className={isUnchanged ? "opacity-60" : ""}>
                      <td className="px-4 py-2.5 text-[#EDEDED]">
                        {ch.title_ru}
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums whitespace-nowrap">
                        {isUnchanged ? (
                          <>
                            <span className="text-[#71717A]">
                              {ch.current_display || "н/д"}
                            </span>
                            <span className="ml-2 text-[11px] text-[#71717A]">
                              без изменений
                            </span>
                          </>
                        ) : (
                          <>
                            <span className="text-[#71717A]">
                              {ch.current_display || "н/д"}
                            </span>
                            <span className="mx-2 text-[#71717A]">→</span>
                            <span className="text-[#B8FF00]">
                              {ch.proposed_display}
                            </span>
                          </>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-[#A1A1AA]">
                        {ch.reason_ru}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          );
        })() : null}
      </section>
    </div>
  );
}
