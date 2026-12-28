import { useMemo, useState } from "react";
import {
  Cpu,
  Gamepad2,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  Snail,
  Snowflake,
  Zap,
} from "lucide-react";
import type {
  AiConfig,
  AiPowerPlanProposal,
  AiProviderPreset,
  CpuTopology,
  HardwareSpecs,
  PowerPlanGoal,
  PowerPlanState,
} from "../types/contract";

export interface PowerViewProps {
  specs: HardwareSpecs | null;
  topology: CpuTopology | null;
  aiConfig: AiConfig;
  aiProviders: AiProviderPreset[];
  powerPlanState: PowerPlanState | null;
  powerPlanProposal: AiPowerPlanProposal | null;
  powerPlanBusy: boolean;
  powerPlanError: string | null;
  onProposeOfflinePowerPlan: (goal: PowerPlanGoal) => void;
  onProposePowerPlan: (goal: PowerPlanGoal, comment: string) => void;
  onApplyPowerPlan: (proposal: AiPowerPlanProposal) => void;
  onRevertPowerPlan: () => void;
  onDiscardProposal: () => void;
  onOpenApiConfig: () => void;
}

interface GoalMeta {
  id: PowerPlanGoal;
  label: string;
  hint: string;
  stickerClass: string;
  renderIcon: () => React.ReactNode;
}

const GOALS: GoalMeta[] = [
  {
    id: "esports",
    label: "Esports / Low Latency",
    hint: "Минимальные задержки CPU, USB и PCIe без энергосбережения",
    stickerClass: "bg-sticker-amber-bg text-sticker-amber-fg",
    renderIcon: () => <Zap size={18} strokeWidth={1.9} />,
  },
  {
    id: "balanced_gaming",
    label: "Balanced Gaming",
    hint: "Высокая производительность в играх без лишнего нагрева в простое",
    stickerClass: "bg-sticker-indigo-bg text-sticker-indigo-fg",
    renderIcon: () => <Gamepad2 size={18} strokeWidth={1.9} />,
  },
  {
    id: "quiet_cool",
    label: "Quiet / Cool",
    hint: "Снижение шума кулеров и температур под нагрузкой",
    stickerClass: "bg-sticker-cyan-bg text-sticker-cyan-fg",
    renderIcon: () => <Snowflake size={18} strokeWidth={1.9} />,
  },
  {
    id: "battery_saver",
    label: "Battery Saver",
    hint: "Максимальная автономность при работе от аккумулятора",
    stickerClass: "bg-sticker-sage-bg text-sticker-sage-fg",
    renderIcon: () => <Snail size={18} strokeWidth={1.9} />,
  },
];

function formatModelName(raw: string): string {
  return raw.trim().replace(/^models\//i, "");
}

function formatPowerRowTitle(
  titleRu: string,
  arch: string | undefined
): string {
  if (
    arch === "intel_hybrid" &&
    titleRu.includes("Class 0") &&
    !titleRu.includes("Class 0 E-ядра")
  ) {
    return titleRu.replace("Class 0", "Class 0 E-ядра");
  }
  return titleRu;
}

export function PowerView({
  specs,
  topology,
  aiConfig,
  aiProviders,
  powerPlanState,
  powerPlanProposal,
  powerPlanBusy,
  powerPlanError,
  onProposeOfflinePowerPlan,
  onProposePowerPlan,
  onApplyPowerPlan,
  onRevertPowerPlan,
  onDiscardProposal,
  onOpenApiConfig,
}: PowerViewProps) {
  const [goal, setGoal] = useState<PowerPlanGoal>("esports");
  const [comment, setComment] = useState("");

  const activePreset = useMemo(
    () =>
      aiProviders.find((p) => p.id === (aiConfig.provider_id || "gemini")) ??
      aiProviders[0] ?? {
        id: "gemini",
        name: "Google Gemini",
        short_name: "Gemini",
        badge: "FREE TIER",
        base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
        default_model: "",
        preset_models: [],
        key_url: "",
        requires_key: true,
      },
    [aiConfig.provider_id, aiProviders]
  );

  const isKeyMissing =
    activePreset.requires_key && aiConfig.api_key.trim().length === 0;
  const displayModel =
    formatModelName(aiConfig.model) ||
    formatModelName(activePreset.default_model) ||
    "Модель не выбрана";
  const isDesktop =
    topology?.form_factor === "desktop" || specs?.device_type === "Desktop";

  return (
    <div className="p-5 space-y-4 max-w-[1440px] mx-auto">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-on-surface leading-tight">
              Планы электропитания
            </h1>
            <span className="h-6 px-3 rounded-full bg-surface-high text-[11px] font-medium text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
              <span
                aria-hidden="true"
                className={[
                  "w-2 h-2 rounded-full shrink-0",
                  isKeyMissing ? "bg-warn" : "bg-ok",
                ].join(" ")}
              />
              <span>
                {activePreset.short_name} · {displayModel}
              </span>
            </span>
          </div>
          <p className="text-[13px] text-on-surface-variant">
            Настройка скрытых параметров процессора и шины на базе чистого
            Balanced (офлайн или через AI)
          </p>
        </div>

        {powerPlanState ? (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="h-9 px-3.5 rounded-full bg-ok-container text-ok text-[12px] font-medium inline-flex items-center whitespace-nowrap shrink-0">
              {powerPlanState.plan_name}
            </span>
            <button
              type="button"
              disabled={powerPlanBusy}
              onClick={onRevertPowerPlan}
              className="h-9 px-4 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
            >
              <RotateCcw
                size={13}
                strokeWidth={1.75}
                className="text-on-surface-variant"
              />
              <span>Откатить схему</span>
            </button>
          </div>
        ) : null}
      </header>

      {specs || topology ? (
        <div className="fo-surface bg-surface-container rounded-[20px] px-4 py-3 flex flex-wrap items-center gap-2.5 text-[12px] text-on-surface-variant">
          {topology ? (
            <span className="h-6 px-2.5 rounded-full bg-primary-container text-on-primary-container text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
              <Cpu size={12} strokeWidth={1.85} />
              <span>{topology.arch_label}</span>
            </span>
          ) : null}
          <span className="h-6 px-2.5 rounded-full bg-secondary-container text-on-secondary-container text-[11px] font-medium inline-flex items-center whitespace-nowrap shrink-0">
            База: Balanced
          </span>
          <span aria-hidden="true" className="opacity-50">
            ·
          </span>
          <span>
            Профиль:{" "}
            <span className="text-on-surface font-medium">
              {specs?.device_type ??
                (topology?.form_factor === "laptop" ? "Laptop" : "Desktop")}
            </span>
          </span>
          <span aria-hidden="true" className="opacity-50">
            ·
          </span>
          <span className="truncate">
            CPU:{" "}
            <span className="text-on-surface font-medium">
              {topology?.cpu_name || specs?.cpu.name}
            </span>
          </span>
          {specs?.gpus[0] || topology?.gpu_name ? (
            <>
              <span aria-hidden="true" className="opacity-50">
                ·
              </span>
              <span className="truncate">
                GPU:{" "}
                <span className="text-on-surface font-medium">
                  {specs?.gpus[0]?.name || topology?.gpu_name}
                </span>
              </span>
            </>
          ) : null}
        </div>
      ) : null}

      {isKeyMissing ? (
        <div className="bg-warn-container text-warn rounded-[16px] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[12px]">
          <span>
            API-ключ ({activePreset.name}) не задан — доступен мгновенный
            офлайн-подбор пресета или настройка ключа для AI
          </span>
          <button
            type="button"
            onClick={onOpenApiConfig}
            className="h-8 px-3.5 rounded-full bg-surface-container text-on-surface text-[11px] font-medium whitespace-nowrap shrink-0"
          >
            Настроить API
          </button>
        </div>
      ) : null}

      <section className="fo-surface bg-surface-container rounded-[24px] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Zap size={15} strokeWidth={1.75} className="text-primary" />
          <h2 className="text-[14px] font-semibold text-on-surface">
            Профиль электропитания
          </h2>
        </div>

        <div className="grid grid-cols-4 gap-3">
          {GOALS.map((g) => {
            const active = goal === g.id;
            const isLaptopHint = isDesktop && g.id === "battery_saver";
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => setGoal(g.id)}
                disabled={powerPlanBusy}
                className={[
                  "rounded-[20px] p-4 text-left flex flex-col gap-3 transition-[background-color,color,opacity] duration-150",
                  active
                    ? "bg-primary-container text-on-primary-container"
                    : "bg-surface-high/70 hover:bg-surface-high text-on-surface",
                  isLaptopHint && !active ? "opacity-65 hover:opacity-95" : "",
                ].join(" ")}
              >
                <div className="flex items-start justify-between gap-2 w-full">
                  <span
                    className={[
                      "w-9 h-9 rounded-2xl inline-flex items-center justify-center shrink-0",
                      g.stickerClass,
                    ].join(" ")}
                    aria-hidden="true"
                  >
                    {g.renderIcon()}
                  </span>
                  {isLaptopHint ? (
                    <span className="px-2 py-0.5 rounded-full bg-surface-container text-[10px] font-medium text-on-surface-variant shrink-0">
                      для ноутбуков
                    </span>
                  ) : null}
                </div>

                <div className="space-y-1">
                  <div className="text-[13px] font-semibold leading-snug">
                    {g.label}
                  </div>
                  <p
                    className={[
                      "text-[11px] leading-snug",
                      active
                        ? "text-on-primary-container/85"
                        : "text-on-surface-variant",
                    ].join(" ")}
                  >
                    {g.hint}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Комментарий для ИИ (например: играю в CS2, важен тихий кулер ночью)"
            disabled={powerPlanBusy}
            className="h-10 flex-1 min-w-[260px] rounded-full bg-surface-high px-4 text-[12px] text-on-surface placeholder:text-on-surface-variant focus:outline-none"
          />

          <button
            type="button"
            disabled={powerPlanBusy}
            onClick={() => onProposeOfflinePowerPlan(goal)}
            title="Детерминированный подбор под архитектуру CPU без API-ключа"
            className="h-10 px-4 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50"
          >
            <Cpu size={14} strokeWidth={1.75} className="text-on-surface-variant" />
            <span>Подобрать офлайн</span>
          </button>

          <button
            type="button"
            disabled={powerPlanBusy}
            onClick={() => onProposePowerPlan(goal, comment)}
            className="h-10 px-5 rounded-full bg-primary text-on-primary hover:opacity-90 text-[12px] font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-opacity duration-150 disabled:opacity-50"
          >
            {powerPlanBusy ? (
              <>
                <Loader2 size={14} strokeWidth={1.75} className="animate-spin" />
                <span>Подбор схемы...</span>
              </>
            ) : (
              <>
                <SlidersHorizontal size={14} strokeWidth={1.75} />
                <span>Сгенерировать схему (AI)</span>
              </>
            )}
          </button>
        </div>

        {powerPlanError ? (
          <div className="bg-error-container text-on-error-container rounded-[16px] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <span className="break-words min-w-0 flex-1">
              {powerPlanError}
            </span>
            <button
              type="button"
              onClick={onOpenApiConfig}
              className="h-7 px-3 rounded-full bg-surface-container text-on-surface text-[11px] font-medium whitespace-nowrap shrink-0"
            >
              Настроить API
            </button>
          </div>
        ) : null}

        {powerPlanProposal
          ? (() => {
              const totalCount = powerPlanProposal.changes.length;
              const changedCount = powerPlanProposal.changes.filter(
                (ch) =>
                  ch.supported !== false &&
                  (ch.current_value === null ||
                    ch.current_value !== ch.proposed_value)
              ).length;
              return (
                <div className="bg-surface-low rounded-[24px] overflow-hidden">
                  <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] font-semibold text-on-surface">
                          {powerPlanProposal.plan_name}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full bg-primary-container text-on-primary-container text-[11px] font-medium">
                          {powerPlanProposal.source === "offline"
                            ? "Офлайн-пресет"
                            : "AI"}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full bg-secondary-container text-on-secondary-container text-[11px] font-medium tabular-nums">
                          Изменений: {changedCount} из {totalCount}
                        </span>
                      </div>
                      <div className="text-[12px] text-on-surface-variant">
                        {powerPlanProposal.summary_ru}
                      </div>
                      {powerPlanProposal.idle_behavior_ru ? (
                        <div className="text-[11px] text-on-surface-variant">
                          {powerPlanProposal.idle_behavior_ru}
                        </div>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={powerPlanBusy}
                        onClick={onDiscardProposal}
                        className="h-8 px-4 rounded-full bg-surface-high hover:bg-surface-highest text-[12px] font-medium text-on-surface-variant hover:text-on-surface whitespace-nowrap shrink-0 transition-colors duration-150"
                      >
                        Отмена
                      </button>
                      <button
                        type="button"
                        disabled={powerPlanBusy}
                        onClick={() => onApplyPowerPlan(powerPlanProposal)}
                        className="h-8 px-4 rounded-full bg-primary text-on-primary hover:opacity-90 text-[12px] font-semibold whitespace-nowrap shrink-0 transition-opacity duration-150"
                      >
                        Применить схему
                      </button>
                    </div>
                  </div>

                  {powerPlanProposal.warnings &&
                  powerPlanProposal.warnings.length > 0 ? (
                    <div className="mx-5 mb-3 rounded-[14px] bg-warn-container px-3.5 py-2 text-[11px] text-warn space-y-0.5">
                      {powerPlanProposal.warnings.map((w, idx) => (
                        <div key={idx}>{w}</div>
                      ))}
                    </div>
                  ) : null}

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-surface-container/60 text-[11px] font-medium text-on-surface-variant">
                          <th className="px-5 py-2.5">Параметр</th>
                          <th className="px-3 py-2.5">
                            Текущее → Предлагаемое
                          </th>
                          <th className="px-5 py-2.5">
                            Зачем под вашу архитектуру
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-outline-variant/40 text-[12px]">
                        {powerPlanProposal.changes.map((ch) => {
                          const isUnsupported = ch.supported === false;
                          const isUnchanged =
                            !isUnsupported &&
                            ch.current_value !== null &&
                            ch.current_value === ch.proposed_value;
                          return (
                            <tr
                              key={ch.key}
                              className={
                                isUnsupported || isUnchanged ? "opacity-55" : ""
                              }
                            >
                              <td
                                className="px-5 py-3 text-on-surface font-medium"
                                title={`${ch.subgroup_guid} / ${ch.setting_guid}`}
                              >
                                <div>
                                  {formatPowerRowTitle(
                                    ch.title_ru,
                                    powerPlanProposal.topology?.arch ??
                                      topology?.arch
                                  )}
                                </div>
                                {ch.alias ? (
                                  <div className="text-[10px] text-on-surface-variant font-normal mt-0.5">
                                    {ch.alias} · {ch.ac_or_dc.toUpperCase()}
                                  </div>
                                ) : null}
                              </td>
                              <td className="px-3 py-3 tabular-nums whitespace-nowrap">
                                {isUnsupported ? (
                                  <span className="text-on-surface-variant">
                                    не поддерживается CPU
                                  </span>
                                ) : isUnchanged ? (
                                  <>
                                    <span className="text-on-surface-variant">
                                      {ch.current_display || "н/д"}
                                    </span>
                                    <span className="ml-2 text-[11px] text-on-surface-variant">
                                      без изменений
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <span className="text-on-surface-variant">
                                      {ch.current_display || "н/д"}
                                    </span>
                                    <span className="mx-2 text-on-surface-variant">
                                      →
                                    </span>
                                    <span className="text-primary font-semibold">
                                      {ch.proposed_display}
                                    </span>
                                  </>
                                )}
                              </td>
                              <td className="px-5 py-3 text-on-surface-variant">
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
            })()
          : null}
      </section>
    </div>
  );
}
