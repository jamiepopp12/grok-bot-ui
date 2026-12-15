/** Procedural waveform. Listening is a cyan line under the avatar. Talking is a gold arc. */
export function Squiggle({ mode, level }: { mode: "listen" | "talk" | "off"; level: number }) {
  if (mode === "off") return null;
  const amp = Math.max(0.15, Math.min(1, level));
  const talk = mode === "talk";
  const d = talk
    ? `M2 28 C 12 ${28 - 22 * amp}, 22 ${6 + 8 * amp}, 32 28 S 52 ${28 - 18 * amp}, 62 28 S 82 ${8 * amp}, 86 28`
    : `M2 22 Q 12 ${22 - 12 * amp} 22 22 T 42 22 T 62 22 T 82 22`;
  return (
    <svg className={`popbot-squiggle is-${mode}`} data-testid={`squiggle-${mode}`} viewBox="0 0 88 32" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
