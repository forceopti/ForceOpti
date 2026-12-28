import { useEffect, useRef, useState } from "react";

export interface TelemetrySample {
  cpu: number;
  ramPercent: number;
  ts: number;
}

export interface TelemetryChartProps {
  history: TelemetrySample[];
}

const MAX_SAMPLES = 60;
const SVG_HEIGHT = 196;
const PAD_LEFT = 36;
const PAD_RIGHT = 12;
const PAD_TOP = 12;
const PAD_BOTTOM = 24;
const Y_TICKS = [0, 25, 50, 75, 100];
const X_TICKS = [
  { ratio: 0, label: "-90s" },
  { ratio: 1 / 3, label: "-60s" },
  { ratio: 2 / 3, label: "-30s" },
  { ratio: 1, label: "0s" },
];

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

export function TelemetryChart({ history }: TelemetryChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [svgWidth, setSvgWidth] = useState(680);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;

    const updateWidth = () => {
      const next = Math.round(el.clientWidth);
      if (next > 120) {
        setSvgWidth(next);
      }
    };

    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const plotW = Math.max(10, svgWidth - PAD_LEFT - PAD_RIGHT);
  const plotH = Math.max(10, SVG_HEIGHT - PAD_TOP - PAD_BOTTOM);
  const stepX = plotW / (MAX_SAMPLES - 1);

  const visible = history.slice(-MAX_SAMPLES);
  const latest = visible.length > 0 ? visible[visible.length - 1] : null;

  const toX = (index: number) => {
    const offsetFromRight = visible.length - 1 - index;
    return PAD_LEFT + plotW - offsetFromRight * stepX;
  };

  const toY = (percent: number) => {
    const clamped = clampPercent(percent);
    return PAD_TOP + plotH - (clamped / 100) * plotH;
  };

  const cpuPoints = visible.map((sample, idx) => ({
    x: toX(idx),
    y: toY(sample.cpu),
  }));

  const ramPoints = visible.map((sample, idx) => ({
    x: toX(idx),
    y: toY(sample.ramPercent),
  }));

  const cpuLine = cpuPoints
    .map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(" ");
  const ramLine = ramPoints
    .map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(" ");

  const baselineY = PAD_TOP + plotH;
  const cpuAreaPath =
    cpuPoints.length >= 2
      ? [
          `M ${cpuPoints[0].x.toFixed(1)} ${baselineY.toFixed(1)}`,
          ...cpuPoints.map(
            (pt) => `L ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`
          ),
          `L ${cpuPoints[cpuPoints.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)}`,
          "Z",
        ].join(" ")
      : "";

  const lastCpuPoint =
    cpuPoints.length > 0 ? cpuPoints[cpuPoints.length - 1] : null;
  const lastRamPoint =
    ramPoints.length > 0 ? ramPoints[ramPoints.length - 1] : null;

  return (
    <section className="fo-surface fo-card bg-[#111113] border border-[#222226] rounded-[8px] p-4 flex flex-col flex-1 min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div className="space-y-1">
          <h2 className="text-[14px] font-medium text-[#EDEDED] leading-tight">
            Нагрузка в реальном времени
          </h2>
          <p className="font-mono tabular-nums text-[12px] text-[#71717A] leading-none">
            Окно 90 сек · шаг 1.5 сек
          </p>
        </div>

        <div className="flex items-center gap-4 font-mono tabular-nums text-[12px]">
          <div className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className="w-3 h-[2px] bg-[#B8FF00] inline-block"
            />
            <span className="text-[#A1A1AA]">CPU</span>
            <span className="text-[#EDEDED] min-w-[44px] text-right">
              {latest ? `${clampPercent(latest.cpu).toFixed(1)}%` : "—"}
            </span>
          </div>
          <div className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className="w-3 border-t border-dashed border-[#71717A] inline-block"
            />
            <span className="text-[#A1A1AA]">RAM</span>
            <span className="text-[#A1A1AA] min-w-[44px] text-right">
              {latest ? `${clampPercent(latest.ramPercent).toFixed(1)}%` : "—"}
            </span>
          </div>
        </div>
      </div>

      <div ref={containerRef} className="w-full h-[196px] relative">
        <svg
          width="100%"
          height={SVG_HEIGHT}
          viewBox={`0 0 ${svgWidth} ${SVG_HEIGHT}`}
          role="img"
          aria-label="График загрузки CPU и памяти RAM за последние 90 секунд"
          className="block w-full h-[196px]"
        >
          {Y_TICKS.map((tick) => {
            const y = Math.round(toY(tick)) + 0.5;
            return (
              <g key={tick}>
                <line
                  x1={PAD_LEFT}
                  y1={y}
                  x2={PAD_LEFT + plotW}
                  y2={y}
                  stroke="#1D1D21"
                  strokeWidth={1}
                />
                <text
                  x={0}
                  y={y + 3}
                  fill="#71717A"
                  fontSize="10"
                  fontFamily="JetBrains Mono, ui-monospace, Consolas, monospace"
                >
                  {tick}%
                </text>
              </g>
            );
          })}

          {X_TICKS.map(({ ratio, label }) => {
            const x = Math.round(PAD_LEFT + plotW * ratio) + 0.5;
            const anchor =
              ratio === 0 ? "start" : ratio === 1 ? "end" : "middle";
            return (
              <g key={label}>
                <line
                  x1={x}
                  y1={PAD_TOP}
                  x2={x}
                  y2={PAD_TOP + plotH}
                  stroke="#1D1D21"
                  strokeWidth={1}
                />
                <text
                  x={x}
                  y={SVG_HEIGHT - 6}
                  textAnchor={anchor}
                  fill="#71717A"
                  fontSize="10"
                  fontFamily="JetBrains Mono, ui-monospace, Consolas, monospace"
                >
                  {label}
                </text>
              </g>
            );
          })}

          {cpuAreaPath ? (
            <path d={cpuAreaPath} fill="rgba(184, 255, 0, 0.06)" />
          ) : null}

          {ramPoints.length >= 2 ? (
            <polyline
              points={ramLine}
              fill="none"
              stroke="#71717A"
              strokeWidth={1.5}
              strokeDasharray="3 3"
              strokeLinejoin="round"
            />
          ) : null}

          {cpuPoints.length >= 2 ? (
            <polyline
              points={cpuLine}
              fill="none"
              stroke="#B8FF00"
              strokeWidth={1.5}
              strokeLinejoin="round"
            />
          ) : null}

          {lastRamPoint ? (
            <circle
              cx={lastRamPoint.x}
              cy={lastRamPoint.y}
              r={2.5}
              fill="#A1A1AA"
            />
          ) : null}

          {lastCpuPoint ? (
            <circle
              cx={lastCpuPoint.x}
              cy={lastCpuPoint.y}
              r={3}
              fill="#B8FF00"
            />
          ) : null}

          {visible.length === 0 ? (
            <text
              x={PAD_LEFT + plotW / 2}
              y={PAD_TOP + plotH / 2}
              textAnchor="middle"
              fill="#71717A"
              fontSize="12"
              fontFamily="JetBrains Mono, ui-monospace, Consolas, monospace"
            >
              Ожидание данных...
            </text>
          ) : null}
        </svg>
      </div>
    </section>
  );
}
