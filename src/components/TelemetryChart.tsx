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
const PAD_LEFT = 38;
const PAD_RIGHT = 14;
const PAD_TOP = 14;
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

function buildSmoothPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return "";
  if (points.length === 1) {
    return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  }

  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

export function TelemetryChart({ history }: TelemetryChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 680, height: 220 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;

    const updateSize = () => {
      const nextW = Math.round(el.clientWidth);
      const nextH = Math.round(el.clientHeight);
      if (nextW > 120 && nextH > 100) {
        setSize({ width: nextW, height: nextH });
      }
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const svgWidth = size.width;
  const svgHeight = size.height;
  const plotW = Math.max(10, svgWidth - PAD_LEFT - PAD_RIGHT);
  const plotH = Math.max(10, svgHeight - PAD_TOP - PAD_BOTTOM);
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
    val: clampPercent(sample.cpu),
  }));

  const ramPoints = visible.map((sample, idx) => ({
    x: toX(idx),
    y: toY(sample.ramPercent),
  }));

  const cpuCurve = buildSmoothPath(cpuPoints);
  const ramCurve = buildSmoothPath(ramPoints);
  const baselineY = PAD_TOP + plotH;

  const cpuAreaPath =
    cpuPoints.length >= 2
      ? `${cpuCurve} L ${cpuPoints[cpuPoints.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${cpuPoints[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`
      : "";

  const lastCpuPoint =
    cpuPoints.length > 0 ? cpuPoints[cpuPoints.length - 1] : null;
  const lastRamPoint =
    ramPoints.length > 0 ? ramPoints[ramPoints.length - 1] : null;

  const y100 = toY(100);
  const y80 = toY(80);
  const isCpuPeak = latest ? clampPercent(latest.cpu) > 80 : false;

  return (
    <section className="fo-surface bg-surface-container rounded-[24px] p-5 flex flex-col flex-1 min-h-[240px] min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3 shrink-0">
        <div>
          <h2 className="text-[14px] font-semibold text-on-surface leading-tight">
            Телеметрия нагрузки
          </h2>
          <p className="tabular-nums text-[11px] text-on-surface-variant mt-0.5">
            Окно 90 сек · шаг 1.5 сек
          </p>
        </div>

        <div className="flex items-center gap-2 tabular-nums text-[11px]">
          <div className="h-7 px-3 rounded-full bg-surface-high inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className="w-2.5 h-[2.5px] rounded-full bg-primary inline-block"
            />
            <span className="text-on-surface-variant">CPU</span>
            <span className={isCpuPeak ? "text-error font-semibold" : "text-on-surface font-semibold"}>
              {latest ? `${clampPercent(latest.cpu).toFixed(1)}%` : "—"}
            </span>
          </div>

          <div className="h-7 px-3 rounded-full bg-surface-high inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className="w-2.5 border-t-[1.5px] border-dashed border-on-surface-variant inline-block"
            />
            <span className="text-on-surface-variant">RAM</span>
            <span className="text-on-surface font-semibold">
              {latest ? `${clampPercent(latest.ramPercent).toFixed(1)}%` : "—"}
            </span>
          </div>

          <div
            className="h-7 px-2.5 rounded-full inline-flex items-center gap-1.5"
            style={{
              backgroundColor: "var(--md-chart-danger-pill-bg)",
              color: "var(--md-chart-danger-pill-text)",
            }}
          >
            <span
              aria-hidden="true"
              className="w-1.5 h-1.5 rounded-full inline-block"
              style={{ backgroundColor: "var(--md-chart-danger-pill-text)" }}
            />
            <span>&gt;80%</span>
          </div>
        </div>
      </div>

      <div
        ref={containerRef}
        className="w-full flex-1 min-h-[160px] relative overflow-hidden"
      >
        <svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          role="img"
          aria-label="График загрузки CPU и памяти RAM за последние 90 секунд"
          className="block absolute inset-0 w-full h-full"
        >
          <defs>
            <linearGradient id="m3-cpu-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--md-primary)" stopOpacity="0.24" />
              <stop offset="100%" stopColor="var(--md-primary)" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          <rect
            x={PAD_LEFT}
            y={y100}
            width={plotW}
            height={Math.max(0, y80 - y100)}
            rx={4}
            fill="var(--md-chart-danger-fill)"
          />

          {Y_TICKS.map((tick) => {
            const y = Math.round(toY(tick)) + 0.5;
            return (
              <g key={tick}>
                <line
                  x1={PAD_LEFT}
                  y1={y}
                  x2={PAD_LEFT + plotW}
                  y2={y}
                  stroke="var(--md-outline-variant)"
                  strokeOpacity={0.55}
                  strokeWidth={1}
                />
                <text
                  x={0}
                  y={y + 3}
                  fill="var(--md-on-surface-variant)"
                  fontSize="10"
                  fontFamily="var(--font-sans)"
                >
                  {tick}%
                </text>
              </g>
            );
          })}

          <line
            x1={PAD_LEFT}
            y1={Math.round(y80) + 0.5}
            x2={PAD_LEFT + plotW}
            y2={Math.round(y80) + 0.5}
            stroke="var(--md-chart-danger-stroke)"
            strokeWidth={1}
            strokeDasharray="4 4"
          />

          {X_TICKS.map(({ ratio, label }) => {
            const x = Math.round(PAD_LEFT + plotW * ratio) + 0.5;
            const anchor =
              ratio === 0 ? "start" : ratio === 1 ? "end" : "middle";
            return (
              <text
                key={label}
                x={x}
                y={svgHeight - 6}
                textAnchor={anchor}
                fill="var(--md-on-surface-variant)"
                fontSize="10"
                fontFamily="var(--font-sans)"
              >
                {label}
              </text>
            );
          })}

          {cpuAreaPath ? (
            <path d={cpuAreaPath} fill="url(#m3-cpu-area)" />
          ) : null}

          {ramPoints.length >= 2 ? (
            <path
              d={ramCurve}
              fill="none"
              stroke="var(--md-on-surface-variant)"
              strokeWidth={1.5}
              strokeDasharray="4 4"
              strokeLinecap="round"
            />
          ) : null}

          {cpuPoints.length >= 2 ? (
            <path
              d={cpuCurve}
              fill="none"
              stroke="var(--md-primary)"
              strokeWidth={2.25}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}

          {lastRamPoint ? (
            <circle
              cx={lastRamPoint.x}
              cy={lastRamPoint.y}
              r={3}
              fill="var(--md-on-surface-variant)"
            />
          ) : null}

          {lastCpuPoint ? (
            <circle
              cx={lastCpuPoint.x}
              cy={lastCpuPoint.y}
              r={4}
              fill={lastCpuPoint.val > 80 ? "var(--md-error)" : "var(--md-primary)"}
            />
          ) : null}

          {visible.length === 0 ? (
            <text
              x={PAD_LEFT + plotW / 2}
              y={PAD_TOP + plotH / 2}
              textAnchor="middle"
              fill="var(--md-on-surface-variant)"
              fontSize="12"
              fontFamily="var(--font-sans)"
            >
              Ожидание данных...
            </text>
          ) : null}
        </svg>
      </div>
    </section>
  );
}
