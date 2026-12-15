/** Procedural waveform. Listening is a cyan line under the avatar. Talking is a gold arc. */
export function Squiggle({ mode, level }: { mode: "listen" | "talk" | "off"; level: number }) {
  if (mode === "off") return null;
  const amp = Math.max(0.15, Math.min(1, level));
  const talk = mode === "talk";
  const d = talk
    ? `M4 18 Q 16 ${18 - 14 * amp} 28 18 T 52 18 T 76 18`
    : `M4 14 Q 14 ${14 - 10 * amp} 24 20 T 44 ${14 + 8 * amp} T 64 14 T 84 ${14 - 6 * amp}`;
  return (
    <svg className={`popbot-squiggle is-${mode}`} data-testid={`squiggle-${mode}`} viewBox="0 0 88 32" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
