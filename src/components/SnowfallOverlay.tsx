import { useEffect, useRef, useState } from "react";
import type { UiTheme } from "../types/contract";

export interface SnowfallOverlayProps {
  enabled: boolean;
  theme: UiTheme;
}

interface SnowflakeParticle {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  driftX: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
  alpha: number;
  color: string;
}

const FLAKE_COUNT = 40;
const DARK_FLAKE_COLORS = ["#FFFFFF", "#B8C6FE"] as const;
const LIGHT_FLAKE_COLORS = ["#94A3B8", "#64748B"] as const;

function createFlake(
  width: number,
  height: number,
  initial: boolean,
  theme: UiTheme
): SnowflakeParticle {
  const palette = theme === "light" ? LIGHT_FLAKE_COLORS : DARK_FLAKE_COLORS;
  const baseAlpha = theme === "light" ? 0.22 + Math.random() * 0.36 : 0.25 + Math.random() * 0.5;
  return {
    x: Math.random() * width,
    y: initial ? Math.random() * height : -8 - Math.random() * 24,
    radius: 1.0 + Math.random() * 1.4,
    speedY: 16 + Math.random() * 22,
    driftX: -4 + Math.random() * 8,
    swayAmp: 8 + Math.random() * 16,
    swayFreq: 0.45 + Math.random() * 0.75,
    phase: Math.random() * Math.PI * 2,
    alpha: baseAlpha,
    color: Math.random() < 0.55 ? palette[0] : palette[1],
  };
}

export function SnowfallOverlay({ enabled, theme }: SnowfallOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === "undefined" || !window.matchMedia) return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const handleChange = (event: MediaQueryListEvent) => {
      setReducedMotion(event.matches);
    };
    setReducedMotion(mq.matches);
    mq.addEventListener("change", handleChange);
    return () => mq.removeEventListener("change", handleChange);
  }, []);

  const active = enabled && !reducedMotion;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (!active) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();

    const flakes: SnowflakeParticle[] = Array.from({ length: FLAKE_COUNT }, () =>
      createFlake(width, height, true, theme)
    );

    let rafId: number | null = null;
    let lastTs = 0;
    let elapsed = 0;

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      lastTs = 0;
    };

    const frame = (ts: number) => {
      if (document.hidden) {
        stopLoop();
        return;
      }

      if (lastTs === 0) {
        lastTs = ts;
      }
      const dt = Math.min((ts - lastTs) / 1000, 0.05);
      lastTs = ts;
      elapsed += dt;

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < flakes.length; i += 1) {
        const f = flakes[i];
        f.y += f.speedY * dt;
        f.x += f.driftX * dt;

        const drawX = f.x + Math.sin(elapsed * f.swayFreq + f.phase) * f.swayAmp;

        if (f.y > height + 8) {
          flakes[i] = createFlake(width, height, false, theme);
          continue;
        }
        if (f.x < -32) {
          f.x = width + 32;
        } else if (f.x > width + 32) {
          f.x = -32;
        }

        ctx.globalAlpha = f.alpha;
        ctx.fillStyle = f.color;
        ctx.beginPath();
        ctx.arc(drawX, f.y, f.radius, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalAlpha = 1;
      rafId = window.requestAnimationFrame(frame);
    };

    const startLoop = () => {
      if (document.hidden || rafId !== null) return;
      lastTs = 0;
      rafId = window.requestAnimationFrame(frame);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startLoop();
      }
    };

    startLoop();
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      stopLoop();
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      ctx.clearRect(0, 0, width, height);
    };
  }, [active, theme]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={[
        "fixed inset-0 w-full h-full pointer-events-none z-[9999] transition-opacity duration-300",
        active ? "opacity-100" : "opacity-0",
      ].join(" ")}
    />
  );
}
