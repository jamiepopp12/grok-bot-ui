import { useEffect, useRef } from "react";
import type { Phase } from "../../core/types";

export function AvatarStage({
  name,
  src,
  phase,
  levelRef,
  accent,
  hangupIn = null,
}: {
  name: string;
  src: string;
  phase: Phase;
  levelRef: { current: number };
  accent: string;
  hangupIn?: number | null;
}) {
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    let raf = 0;
    const draw = () => {
      const level = phase === "speaking" ? levelRef.current : phase === "listening" ? 0.18 : 0.05;
      const scale = 1 + level * 0.08;
      node.style.transform = `scale(${scale.toFixed(3)})`;
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [levelRef, phase]);

  return (
    <div className="flex flex-col items-center" data-testid="avatar-stage">
      <div ref={frame} className={`avatar-frame avatar-${phase}`} style={{ ["--accent" as string]: accent }}>
        <img src={src} alt="" className="avatar-face" />
        {hangupIn ? (
          <div className="hangup-ring" data-testid="hangup-ring" aria-hidden>
            <span>{hangupIn}</span>
          </div>
        ) : null}
      </div>
      <p className="mt-4 text-center text-sm tracking-[0.28em] text-white/70 uppercase">{name}</p>
    </div>
  );
}
