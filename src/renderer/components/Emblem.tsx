export function Emblem({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
      <circle cx="60" cy="60" r="46" fill="none" stroke="currentColor" strokeWidth="1.4" opacity="0.85" />
      <circle cx="60" cy="60" r="38" fill="none" stroke="var(--accent-2)" strokeWidth="0.8" opacity="0.7" />
      <path
        d="M34 72 L46 46 L60 64 L74 40 L88 72"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path d="M38 80 H82" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" />
      <circle cx="74" cy="40" r="2.4" fill="currentColor" />
      <path d="M60 28 V34" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
