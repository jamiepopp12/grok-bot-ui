import { useEffect, useRef } from "react";
import type { Phase } from "../../core/types";

function mix(hex: string, alpha: number): string {
  const value = hex.replace("#", "");
  const r = Number.parseInt(value.slice(0, 2), 16);
  const g = Number.parseInt(value.slice(2, 4), 16);
  const b = Number.parseInt(value.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function Orb({
  phase,
  levelRef,
  accent,
  accent2,
}: {
  phase: Phase;
  levelRef: { current: number };
  accent: string;
  accent2: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let stopped = false;

    const draw = (time: number) => {
      if (stopped) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const current = phaseRef.current;
      const level = levelRef.current;
      const cx = width / 2;
      const cy = height / 2;
      const breathe = reduce ? 0.35 : Math.sin(time * 0.0011) * 0.5 + 0.5;
      const amp =
        current === "speaking"
          ? 0.25 + level * 0.85
          : current === "listening"
            ? 0.35 + (reduce ? 0 : Math.sin(time * 0.006) * 0.12)
            : current === "thinking" || current === "transcribing"
              ? 0.3
              : breathe * 0.22;
      const muted = current === "muted";
      const radius = Math.min(width, height) * 0.27 * (1 + amp * 0.08);
      const glow = ctx.createRadialGradient(cx, cy, radius * 0.2, cx, cy, radius * 2.15);
      glow.addColorStop(0, mix(accent, muted ? 0.05 : 0.16 + amp * 0.28));
      glow.addColorStop(0.55, mix(accent2, muted ? 0.02 : 0.05));
      glow.addColorStop(1, "transparent");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);

      if (current === "listening" || current === "transcribing") {
        const rings = reduce ? 1 : 3;
        for (let i = 0; i < rings; i++) {
          const progress = reduce ? 0.45 + i * 0.2 : (time * 0.00035 + i / rings) % 1;
          ctx.beginPath();
          ctx.arc(cx, cy, radius * (1.12 + progress * 0.95), 0, Math.PI * 2);
          ctx.strokeStyle = mix(accent, (1 - progress) * 0.55);
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
      }

      if (current === "speaking") {
        ctx.beginPath();
        const bars = 80;
        for (let i = 0; i < bars; i++) {
          const angle = (i / bars) * Math.PI * 2;
          const wobble = 0.3 + 0.7 * Math.abs(Math.sin(i * 0.47 + (reduce ? 0 : time * 0.007)));
          const len = radius * (1.16 + level * wobble * 0.62);
          const x = cx + Math.cos(angle) * len;
          const y = cy + Math.sin(angle) * len;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = mix(accent, 0.8);
        ctx.lineWidth = 1.7;
        ctx.stroke();
      }

      const body = ctx.createRadialGradient(cx - radius * 0.32, cy - radius * 0.36, radius * 0.08, cx, cy, radius);
      body.addColorStop(0, muted ? "#2a2a2e" : "#3a3120");
      body.addColorStop(0.45, "#14130f");
      body.addColorStop(1, "#07060a");
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = body;
      ctx.fill();
      ctx.strokeStyle = mix(accent, muted ? 0.25 : 0.9);
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(reduce ? 0.6 : time * 0.00035);
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.78, 0.15, 1.7);
      ctx.strokeStyle = mix(accent2, muted ? 0.2 : 0.85);
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.78, 2.5, 3.7);
      ctx.strokeStyle = mix(accent, muted ? 0.15 : 0.45);
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();

      if (current === "thinking" || current === "transcribing") {
        const dots = 3;
        for (let i = 0; i < dots; i++) {
          const angle = (reduce ? i : time * 0.0028) + (i * Math.PI * 2) / dots;
          ctx.beginPath();
          ctx.arc(cx + Math.cos(angle) * radius * 1.22, cy + Math.sin(angle) * radius * 0.38, 3.4, 0, Math.PI * 2);
          ctx.fillStyle = i === 1 ? accent2 : accent;
          ctx.fill();
        }
      }

      if (muted) {
        ctx.beginPath();
        ctx.moveTo(cx - radius * 0.7, cy - radius * 0.7);
        ctx.lineTo(cx + radius * 0.7, cy + radius * 0.7);
        ctx.strokeStyle = "rgba(255, 196, 120, 0.8)";
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
    };
  }, [accent, accent2, levelRef]);

  return <canvas ref={canvasRef} className="h-full w-full" />;
}
