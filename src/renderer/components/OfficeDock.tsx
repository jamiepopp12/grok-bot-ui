import { useEffect, useRef, useState } from "react";
import { Emblem } from "./Emblem";
import { playOfficeChime } from "../audio/chime";
import { getBridge } from "../bridge";
import { speakOffice } from "../office-speech";
import type { OfficeLauncher } from "../../core/types";
import type { AgendaEvent, DashboardModel, EmailTriage, NoteFile, OfficeAlert, OfficeCommand, OfficeResult, OfficeStatus, OfficeView } from "../../office/types";
import { formatDayTime } from "../../office/time";
import { SHOT_AGENDA, SHOT_DASHBOARD, SHOT_EMAIL, SHOT_HEADS, SHOT_NOTES, SHOT_REMINDER, SHOT_STATUS } from "../../office/fixtures";

const TABS: { id: OfficeView; label: string }[] = [
  { id: "dashboard", label: "Desk" },
  { id: "agenda", label: "Agenda" },
  { id: "email", label: "Email" },
  { id: "notes", label: "Notes" },
  { id: "accounts", label: "Accounts" },
];

function emptyResult(speech = ""): OfficeResult {
  return { ok: true, speech, view: null, alert: null, dashboard: null, agenda: [], email: null, notes: [], dictate: false, reminders: [] };
}

export function OfficeDock({
  view,
  cue,
  onView,
}: {
  view: OfficeView | null;
  cue: { id: number; command: OfficeCommand; line: string } | null;
  onView: (view: OfficeView | null) => void;
}) {
  const bridge = getBridge();
  const [dashboard, setDashboard] = useState<DashboardModel | null>(null);
  const [agenda, setAgenda] = useState<AgendaEvent[]>([]);
  const [email, setEmail] = useState<EmailTriage | null>(null);
  const [notes, setNotes] = useState<NoteFile[]>([]);
  const [status, setStatus] = useState<OfficeStatus | null>(null);
  const [reply, setReply] = useState("");
  const [toast, setToast] = useState<OfficeAlert | null>(null);
  const [dictate, setDictate] = useState(false);

  const skipLoad = useRef(false);
  const apply = (result: OfficeResult | void, speak: boolean) => {
    if (!result) return;
    if (result.speech) {
      setReply(result.speech);
      if (speak) speakOffice(result.speech);
    }
    if (result.dashboard) setDashboard(result.dashboard);
    if (result.agenda.length) setAgenda(result.agenda);
    if (result.email) setEmail(result.email);
    if (result.view === "notes" || result.notes.length) setNotes(result.notes);
    setDictate(result.dictate);
    if (result.view) {
      skipLoad.current = true;
      onView(result.view);
    }
    if (result.alert) {
      setToast(result.alert);
      playOfficeChime();
    }
  };

  useEffect(() => {
    if (!cue) return;
    void bridge.officeCommand(cue.command).then((result) => apply(result, true));
  }, [cue?.id]);

  useEffect(() => bridge.onOfficeAlert((alert) => {
    setToast(alert);
    playOfficeChime();
    if (alert.kind === "meeting") speakOffice(`${alert.body} ${alert.title}`);
  }), [bridge]);

  useEffect(() => {
    if (!view) return;
    const command: OfficeCommand = view === "dashboard" ? { type: "dashboard" } : view === "agenda" ? { type: "agenda" } : view === "email" ? { type: "email" } : view === "notes" ? { type: "notes-list" } : { type: "accounts" };
    if (skipLoad.current) {
      skipLoad.current = false;
      if (view === "accounts") void bridge.officeStatus().then(setStatus);
      return;
    }
    if (view === "accounts") {
      void bridge.officeStatus().then(setStatus);
      return;
    }
    void bridge.officeCommand(command).then((result) => apply(result, false));
  }, [view]);

  return (
    <>
      {reply && !view ? <p className="office-reply" data-testid="office-reply">{reply}</p> : null}
      {toast ? <AlertCard alert={toast} onClose={() => setToast(null)} /> : null}
      {view ? (
        <OfficePanel
          view={view}
          reply={reply}
          dictate={dictate}
          dashboard={dashboard}
          agenda={agenda}
          email={email}
          notes={notes}
          status={status}
          onView={onView}
          onClose={() => onView(null)}
          onRefresh={() => void bridge.officeStatus().then(setStatus)}
        />
      ) : null}
    </>
  );
}

export function OfficePanel({
  view,
  reply,
  dictate,
  dashboard,
  agenda,
  email,
  notes,
  status,
  onView,
  onClose,
  onRefresh,
}: {
  view: OfficeView;
  reply: string;
  dictate: boolean;
  dashboard: DashboardModel | null;
  agenda: AgendaEvent[];
  email: EmailTriage | null;
  notes: NoteFile[];
  status: OfficeStatus | null;
  onView: (view: OfficeView) => void;
  onClose: () => void;
  onRefresh: () => void;
}) {
  return (
    <section className="office-panel" data-testid={`office-${view}`} role="dialog" aria-label="Desk">
      <aside className="office-rail">
        <Emblem className="office-mark" />
        <p className="office-kicker">Popp Bot</p>
        <nav>
          {TABS.map((tab) => (
            <button key={tab.id} type="button" data-active={view === tab.id ? "true" : "false"} onClick={() => onView(tab.id)}>
              {tab.label}
            </button>
          ))}
        </nav>
      </aside>
      <div className="office-body">
        <header>
          <h2>{TABS.find((tab) => tab.id === view)?.label}</h2>
          <button type="button" onClick={onClose} aria-label="Close desk">Close</button>
        </header>
        {reply ? <p className="office-speech">{reply}</p> : null}
        {dictate ? <p className="office-dictate">Taking a note. Say save the note when you finish.</p> : null}
        {view === "dashboard" ? <DashboardView model={dashboard} /> : null}
        {view === "agenda" ? <AgendaView events={agenda} /> : null}
        {view === "email" ? <EmailView email={email} /> : null}
        {view === "notes" ? <NotesView notes={notes} /> : null}
        {view === "accounts" ? <AccountsView status={status} onRefresh={onRefresh} /> : null}
      </div>
    </section>
  );
}

function DashboardView({ model }: { model: DashboardModel | null }) {
  if (!model) return <p className="office-muted">Loading the desk.</p>;
  return (
    <div className="office-grid">
      <article className="office-card office-weather">
        <p>Weather</p>
        <h3>{model.weather.tempF == null ? "Offline" : `${model.weather.tempF}°`}</h3>
        <span>{model.weather.error || `${model.weather.summary} · ${model.weather.label}`}</span>
        {model.weather.highF != null ? <span>{`High ${model.weather.highF}°  Low ${model.weather.lowF}°  Rain ${model.weather.rain ?? 0}%`}</span> : null}
      </article>
      <article className="office-card">
        <p>Treasury 10-year</p>
        <h3>{model.rate.yield == null ? "Offline" : model.rate.yield.toFixed(2)}</h3>
        <span>{model.rate.error || "Daily Treasury yield curve"}</span>
      </article>
      <article className="office-card office-orders">
        <p>Orders</p>
        {model.orders.length ? model.orders.map((order) => (
          <div key={`${order.source}-${order.title}`}>
            <strong>{order.title}</strong>
            <span>{order.shop} · {order.source}</span>
          </div>
        )) : <span>No open orders in the connected shops.</span>}
        {model.connect.map((row) => (
          <div key={row.id} className="office-connect" data-testid={`connect-${row.id}`}>
            <strong>{row.name}</strong>
            <span>{row.detail}</span>
          </div>
        ))}
      </article>
    </div>
  );
}

function AgendaView({ events }: { events: AgendaEvent[] }) {
  if (!events.length) return <p className="office-muted">Nothing on the calendar today, or the accounts are not connected.</p>;
  return (
    <ul className="office-list">
      {events.map((event) => (
        <li key={event.id}>
          <strong>{event.allDay ? "All day" : formatDayTime(new Date(event.start))}</strong>
          <span>{event.title}</span>
          <em>{event.source === "google" ? "Google" : "Outlook"}{event.location ? ` · ${event.location}` : ""}</em>
        </li>
      ))}
    </ul>
  );
}

function EmailView({ email }: { email: EmailTriage | null }) {
  if (!email) return <p className="office-muted">Ask what is important in your email.</p>;
  const needs = email.items.filter((item) => item.needs);
  return (
    <div>
      <p className="office-muted">{email.judgedBy === "grok-4.3" ? "Ranked with grok-4.3" : "Keyword check"}{email.note ? ` · ${email.note}` : ""} · {email.unread} unread · read only</p>
      <ul className="office-list">
        {(needs.length ? needs : email.items).map((item) => (
          <li key={item.id} data-needs={item.needs ? "true" : "false"}>
            <strong>{item.subject}</strong>
            <span>{item.from}</span>
            <em>{item.reason}</em>
          </li>
        ))}
      </ul>
    </div>
  );
}

function NotesView({ notes }: { notes: NoteFile[] }) {
  if (!notes.length) return <p className="office-muted">No notes yet. Say take a note, then the sentence.</p>;
  return (
    <ul className="office-list">
      {notes.map((note) => (
        <li key={note.name}>
          <strong>{note.title}</strong>
          <span>{note.preview}</span>
        </li>
      ))}
    </ul>
  );
}

function AccountsView({ status, onRefresh }: { status: OfficeStatus | null; onRefresh: () => void }) {
  const bridge = getBridge();
  const [lead, setLead] = useState(status?.prefs.meetingLeadMin ?? 10);
  const [place, setPlace] = useState(status?.prefs.weatherLabel ?? "ChampionsGate / Celebration");
  const [lat, setLat] = useState(String(status?.prefs.weatherLat ?? 28.29));
  const [lon, setLon] = useState(String(status?.prefs.weatherLon ?? -81.58));
  const [notesDir, setNotesDir] = useState(status?.prefs.notesDir ?? "");
  const [googleId, setGoogleId] = useState(status?.prefs.googleClientId ?? "");
  const [microsoftId, setMicrosoftId] = useState(status?.prefs.microsoftClientId ?? "");
  const [launchers, setLaunchers] = useState<OfficeLauncher[]>(status?.launchers ?? []);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!status) return;
    setLead(status.prefs.meetingLeadMin);
    setPlace(status.prefs.weatherLabel);
    setLat(String(status.prefs.weatherLat));
    setLon(String(status.prefs.weatherLon));
    setNotesDir(status.prefs.notesDir);
    setGoogleId(status.prefs.googleClientId);
    setMicrosoftId(status.prefs.microsoftClientId);
    setLaunchers(status.launchers);
  }, [status]);
  const save = async () => {
    const next = await bridge.officeSave({
      meetingLeadMin: lead,
      weatherLabel: place,
      weatherLat: Number(lat),
      weatherLon: Number(lon),
      notesDir,
      googleClientId: googleId,
      microsoftClientId: microsoftId,
      launchers,
    });
    if (next) setMessage("Saved on this PC.");
    onRefresh();
  };
  const connect = async (provider: "google" | "microsoft") => {
    await save();
    const result = await bridge.officeConnect(provider);
    setMessage(result.message);
    onRefresh();
  };
  return (
    <div className="office-accounts" data-testid="office-accounts-form">
      <div className="office-account-row">
        <div>
          <h3>Google</h3>
          <p>{status?.google.connected ? `Connected${status.google.account ? ` as ${status.google.account}` : ""}` : "Not connected"}</p>
        </div>
        {status?.google.connected ? (
          <button type="button" onClick={() => void bridge.officeDisconnect("google").then(onRefresh)}>Disconnect</button>
        ) : (
          <button type="button" onClick={() => void connect("google")}>Connect</button>
        )}
      </div>
      <label>Google client ID<input value={googleId} onChange={(event) => setGoogleId(event.target.value)} autoComplete="off" spellCheck={false} /></label>
      <details className="office-setup">
        <summary>What to create for Google</summary>
        <p>{status?.setup.google}</p>
      </details>
      <div className="office-account-row">
        <div>
          <h3>Microsoft 365 / Outlook</h3>
          <p>{status?.microsoft.connected ? `Connected${status.microsoft.account ? ` as ${status.microsoft.account}` : ""}` : "Not connected"}</p>
        </div>
        {status?.microsoft.connected ? (
          <button type="button" onClick={() => void bridge.officeDisconnect("microsoft").then(onRefresh)}>Disconnect</button>
        ) : (
          <button type="button" onClick={() => void connect("microsoft")}>Connect</button>
        )}
      </div>
      <label>Microsoft client ID<input value={microsoftId} onChange={(event) => setMicrosoftId(event.target.value)} autoComplete="off" spellCheck={false} /></label>
      <details className="office-setup">
        <summary>What to create for Microsoft</summary>
        <p>{status?.setup.microsoft}</p>
      </details>
      <label>Meeting heads-up (minutes)<input type="number" min={1} max={120} value={lead} onChange={(event) => setLead(Number(event.target.value))} /></label>
      <label>Weather place<input value={place} onChange={(event) => setPlace(event.target.value)} /></label>
      <div className="office-split">
        <label>Latitude<input value={lat} onChange={(event) => setLat(event.target.value)} /></label>
        <label>Longitude<input value={lon} onChange={(event) => setLon(event.target.value)} /></label>
      </div>
      <label>Notes folder<input value={notesDir} placeholder="%USERPROFILE%\OneDrive\Popp Bot Notes" onChange={(event) => setNotesDir(event.target.value)} /></label>
      <h3>Apps and folders</h3>
      {launchers.map((item, index) => (
        <div key={item.id} className="office-launcher">
          <input value={item.label} aria-label={`${item.label} name`} onChange={(event) => setLaunchers(launchers.map((row, i) => i === index ? { ...row, label: event.target.value } : row))} />
          <input value={item.target} aria-label={`${item.label} path`} placeholder="Full path to an .exe, shortcut, or folder" onChange={(event) => setLaunchers(launchers.map((row, i) => i === index ? { ...row, target: event.target.value } : row))} />
        </div>
      ))}
      <div className="office-actions">
        <button type="button" onClick={() => setLaunchers([...launchers, { id: `app-${launchers.length + 1}`, label: "New app", kind: "app", target: "" }])}>Add app</button>
        <button type="button" onClick={() => void save()}>Save</button>
      </div>
      {message ? <p className="office-speech">{message}</p> : null}
    </div>
  );
}

export function AlertCard({ alert, onClose }: { alert: OfficeAlert; onClose: () => void }) {
  const testId = alert.kind === "meeting" ? "office-headsup" : "office-reminder";
  return (
    <aside className="office-toast" data-testid={testId} role="status">
      <Emblem className="office-toast-mark" />
      <div>
        <p>{alert.title}</p>
        <strong>{alert.body}</strong>
      </div>
      <button type="button" onClick={onClose} aria-label="Dismiss">×</button>
    </aside>
  );
}

export function OfficeShot({ which }: { which: string }) {
  if (which === "headsup" || which === "reminder") {
    return (
      <main className="popbot-shell office-shot">
        <div className="office-shot-stage">
          <Emblem className="office-shot-avatar" />
        </div>
        <AlertCard alert={which === "headsup" ? SHOT_HEADS : SHOT_REMINDER} onClose={() => undefined} />
      </main>
    );
  }
  const view: OfficeView = which === "settings" || which === "accounts" ? "accounts" : (which as OfficeView);
  return (
    <main className="popbot-shell office-shot">
      <OfficePanel
        view={view}
        reply={view === "email" ? "Two messages need you. From Bob Carter, Invoice 14 is due Friday." : ""}
        dictate={false}
        dashboard={SHOT_DASHBOARD}
        agenda={SHOT_AGENDA}
        email={SHOT_EMAIL}
        notes={SHOT_NOTES}
        status={SHOT_STATUS}
        onView={() => undefined}
        onClose={() => undefined}
        onRefresh={() => undefined}
      />
    </main>
  );
}

export { emptyResult };
