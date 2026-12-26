import { useEffect, useRef, useState, type CSSProperties } from "react";
import { formatTime, unreadCount, type MessageEntry } from "../messages/message-log";

/**
 * z-index for the panel. Existing toasts use 20; this stays below them and changes nothing else.
 * VERIFY against the header/menu z-index values in the CSS before merging (must be <= those).
 */
const PANEL_Z = 15;

const CYAN = "#5fe3ff";
const MONO = 'ui-monospace, "Cascadia Mono", Consolas, "Courier New", monospace';

const toggleStyle: CSSProperties = {
  position: "relative",
  width: 28,
  height: 28,
  padding: 0,
  display: "grid",
  placeItems: "center",
  color: CYAN,
  background: "rgba(6, 16, 34, 0.78)",
  border: "1px solid rgba(95, 227, 255, 0.55)",
  borderRadius: 4,
  boxShadow: "0 0 8px rgba(95, 227, 255, 0.35)",
  cursor: "pointer",
};

const badgeStyle: CSSProperties = {
  position: "absolute",
  top: -6,
  right: -6,
  minWidth: 14,
  height: 14,
  padding: "0 3px",
  boxSizing: "border-box",
  borderRadius: 7,
  background: CYAN,
  color: "#041018",
  fontFamily: MONO,
  fontSize: 9,
  fontWeight: 700,
  lineHeight: "14px",
  textAlign: "center",
  boxShadow: "0 0 6px rgba(95, 227, 255, 0.8)",
  pointerEvents: "none",
};

const panelStyle: CSSProperties = {
  width: 320,
  maxWidth: "calc(100vw - 20px)",
  display: "flex",
  flexDirection: "column",
  background: "rgba(5, 12, 30, 0.88)",
  border: "1px solid rgba(95, 227, 255, 0.55)",
  borderRadius: 4,
  boxShadow: "0 0 14px rgba(95, 227, 255, 0.3), inset 0 0 18px rgba(95, 227, 255, 0.06)",
  fontFamily: MONO,
  color: "#bff3ff",
};

const headStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "3px 6px 3px 8px",
  borderBottom: "1px solid rgba(95, 227, 255, 0.3)",
  fontSize: 10,
  letterSpacing: "0.14em",
  color: CYAN,
};

const closeStyle: CSSProperties = {
  width: 20,
  height: 20,
  padding: 0,
  color: CYAN,
  background: "transparent",
  border: "1px solid rgba(95, 227, 255, 0.4)",
  borderRadius: 3,
  fontFamily: MONO,
  fontSize: 13,
  lineHeight: "16px",
  cursor: "pointer",
};

const logStyle: CSSProperties = {
  maxHeight: 200,
  minHeight: 60,
  overflowY: "auto",
  padding: "4px 8px",
  fontSize: 11,
  lineHeight: 1.45,
};

/** Keeps focus where it was: a mouse press on these buttons never moves focus. */
const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();

export function MessagePanel({ messages }: { messages: readonly MessageEntry[] }) {
  const [open, setOpen] = useState(false);
  const [readId, setReadId] = useState(0);
  const logRef = useRef<HTMLDivElement>(null);
  const lastId = messages.length ? messages[messages.length - 1].id : 0;

  // While expanded, everything is read. Also keep the newest line in view.
  useEffect(() => {
    if (!open) return;
    setReadId(lastId);
    const node = logRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [open, lastId]);

  const unread = open ? 0 : unreadCount(messages, readId);

  return (
    <div
      className="popbot-messages"
      data-testid="message-panel"
      data-open={open ? "true" : "false"}
      style={{ position: "absolute", left: 10, bottom: 10, zIndex: PANEL_Z, pointerEvents: "auto" }}
    >
      {open ? (
        <section style={panelStyle} aria-label="Messages">
          <div style={headStyle}>
            <span>MESSAGES</span>
            <button
              type="button"
              tabIndex={-1}
              style={closeStyle}
              aria-label="Collapse messages"
              title="Collapse messages"
              data-testid="message-panel-close"
              onMouseDown={keepFocus}
              onClick={() => setOpen(false)}
            >
              ×
            </button>
          </div>
          <div ref={logRef} style={logStyle} role="log" aria-live="off" data-testid="message-log">
            {messages.length ? (
              messages.map((item) => (
                <div
                  key={item.id}
                  data-tone={item.tone}
                  style={{ color: item.tone === "error" ? "#ff8aa5" : "#bff3ff", wordBreak: "break-word" }}
                >
                  <span style={{ color: "rgba(95, 227, 255, 0.7)" }}>{formatTime(item.at)}</span> {item.text}
                </div>
              ))
            ) : (
              <div style={{ color: "rgba(95, 227, 255, 0.5)" }}>no messages</div>
            )}
          </div>
        </section>
      ) : (
        <button
          type="button"
          tabIndex={-1}
          style={toggleStyle}
          aria-label={unread ? `Show messages (${unread} unread)` : "Show messages"}
          aria-expanded={false}
          title="Messages"
          data-testid="message-panel-toggle"
          onMouseDown={keepFocus}
          onClick={() => {
            setOpen(true);
            setReadId(lastId);
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 6l6 6-6 6" />
            <path d="M13 18h7" />
          </svg>
          {unread ? (
            <span style={badgeStyle} data-testid="message-unread">
              {unread > 9 ? "9+" : unread}
            </span>
          ) : null}
        </button>
      )}
    </div>
  );
}
