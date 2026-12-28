import { Activity, Cpu, Monitor, SlidersHorizontal, Terminal } from "lucide-react";
import type { NavTab, SystemStats } from "../types/contract";

export interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  appliedCount: number;
  totalTweaks: number;
  logCount: number;
  hasRecentError: boolean;
  stats: SystemStats;
}

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof Activity }[] = [
  { id: "dashboard", label: "Dashboard", icon: Activity },
  { id: "system", label: "System", icon: Monitor },
  { id: "tweaks", label: "Tweaks", icon: SlidersHorizontal },
  { id: "cleaner", label: "AI Cleaner", icon: Cpu },
  { id: "console", label: "Console", icon: Terminal },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  appliedCount,
  totalTweaks,
  logCount,
  hasRecentError,
  stats,
}: SidebarProps) {
  const hasStats = stats.ram_total_gb > 0;
  const cpuText = hasStats ? `${stats.cpu_usage.toFixed(1)}%` : "—";
  const ramText = hasStats
    ? `${stats.ram_used_gb.toFixed(1)} / ${stats.ram_total_gb.toFixed(1)} GB`
    : "—";

  return (
    <aside className="fo-surface w-[196px] shrink-0 border-r border-[#222226] bg-[#09090B] p-3 flex flex-col justify-between select-none">
      <div>
        <div className="px-2 mb-2 text-[12px] text-[#71717A]">Навигация</div>
        <nav aria-label="Разделы" className="space-y-1">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectTab(id)}
                aria-current={isActive ? "page" : undefined}
                className={[
                  "w-full h-9 px-2 rounded-[6px] flex items-center gap-2 relative text-[13px] font-medium transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
                  isActive
                    ? "bg-[#18181B] text-[#EDEDED]"
                    : "text-[#A1A1AA] hover:text-[#EDEDED] hover:bg-[#111113]",
                ].join(" ")}
              >
                {isActive ? (
                  <span
                    aria-hidden="true"
                    className="w-[2px] h-5 bg-[#B8FF00] absolute left-0 top-1/2 -translate-y-1/2 rounded-r-[2px]"
                  />
                ) : null}
                <Icon
                  size={16}
                  strokeWidth={1.5}
                  className={
                    isActive
                      ? "text-[#EDEDED] shrink-0"
                      : "text-[#71717A] shrink-0"
                  }
                />
                <span className="truncate">{label}</span>

                {id === "tweaks" ? (
                  <span className="ml-auto font-mono tabular-nums text-[11px] text-[#71717A]">
                    {appliedCount}/{totalTweaks}
                  </span>
                ) : null}

                {id === "console" ? (
                  <span className="ml-auto inline-flex items-center gap-1.5">
                    {hasRecentError ? (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-[#E5484D] shrink-0"
                        title="Есть ошибка в последней команде"
                      />
                    ) : null}
                    <span className="font-mono tabular-nums text-[11px] text-[#71717A]">
                      {logCount}
                    </span>
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-[#222226] pt-3 px-2 space-y-2">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-2 text-[12px] text-[#A1A1AA]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#4CC38A] shrink-0" />
            <span>Мониторинг</span>
          </span>
          <span className="font-mono tabular-nums text-[11px] text-[#71717A]">
            1.5s
          </span>
        </div>

        <div className="space-y-1 font-mono tabular-nums text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#71717A]">CPU</span>
            <span className="text-[#EDEDED]">{cpuText}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#71717A]">RAM</span>
            <span className="text-[#A1A1AA]">{ramText}</span>
          </div>
        </div>
      </div>
    </aside>
  );
}
