import type { DeskPresenceId } from "../../secretary/call-signals";

/** One compact status. Not a control: no click, hover, or pointer. */
export function StatusPill({ id, label }: { id: DeskPresenceId; label: string }) {
  return (
    <div className="popbot-status-row">
      <p className={`popbot-status is-${id}`} data-status={id}>
        <span className="popbot-status-dot" aria-hidden="true" />
        {label}
      </p>
    </div>
  );
}
