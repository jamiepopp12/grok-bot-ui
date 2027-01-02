import type { DeskView } from "../../secretary/presence";

type BadgeId = DeskView["badge"]["id"];

/**
 * One compact status. Not a control: no click, hover, or pointer.
 * Each state has its own glyph shape so Idle, Idle..., Live and Muted
 * are distinguishable without relying on color alone.
 */
export function StatusPill({ id, label }: { id: BadgeId; label: string }) {
  return (
    <div className="popbot-status-row">
      <p className={`popbot-status is-${id}`} data-status={id} role="status" aria-live="polite">
        <span className="popbot-status-dot" aria-hidden="true">
          <StatusGlyph id={id} />
        </span>
        {label}
      </p>
    </div>
  );
}

function StatusGlyph({ id }: { id: BadgeId }) {
  const common = {
    width: 12,
    height: 12,
    viewBox: "0 0 12 12",
    "aria-hidden": true,
    focusable: false,
  } as const;

  if (id === "live") {
    // Solid dot with an outer ring: active, on air.
    return (
      <svg {...common} data-glyph="live">
        <circle cx="6" cy="6" r="5" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.5" />
        <circle cx="6" cy="6" r="3" fill="currentColor" />
      </svg>
    );
  }
  if (id === "muted") {
    // Hollow ring with a diagonal slash: mic off.
    return (
      <svg {...common} data-glyph="muted">
        <circle cx="6" cy="6" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <path d="M2.6 9.4 9.4 2.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  if (id === "sleeping") {
    // Small dim dot with a dash: dozing.
    return (
      <svg {...common} data-glyph="sleeping">
        <circle cx="6" cy="6" r="2" fill="currentColor" opacity="0.55" />
        <path d="M2.5 6h1.2M8.3 6h1.2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.55" />
      </svg>
    );
  }
  // idle: plain hollow ring.
  return (
    <svg {...common} data-glyph="idle">
      <circle cx="6" cy="6" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}
