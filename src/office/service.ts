import type { OfficeLauncher } from "../core/types";
import { xaiChat } from "../scans/summary";
import { underCap } from "../scans/xai-cost";
import { agendaSpeech, fetchProviderAgenda, mergeAgenda, upcomingHeadsUp } from "./calendar";
import { emailSpeech, fallbackTriage, gmailListUrl, gmailMessageUrl, gmailProfileUrl, graphMeUrl, graphUnreadUrl, mailGet, parseGmailList, parseGmailMessage, parseGraphMessages, parseTriage, triagePrompt, triageView } from "./email";
import { launchAllowed, planLaunch } from "./launch";
import { noteDocument } from "./notes";
import { authorizeUrl, createPkce, exchangeAuthCode, refreshAccess, redactOfficeLog } from "./oauth";
import { deskOrders, loadTenYear } from "./orders";
import { addReminder, cancelReminders, describeReminders, dueReminders, markFired, pendingReminders, reminderSpeech } from "./reminders";
import { GOOGLE_SETUP, MICROSOFT_SETUP } from "./setup";
import { formatWhen } from "./time";
import type { AgendaEvent, DashboardModel, EmailTriage, NoteFile, OfficeAlert, OfficeCommand, OfficePrefs, OfficeProvider, OfficeResult, OfficeStatus, OrderSource, Reminder, StoredAccount, TokenStore } from "./types";
import { loadWeather } from "./weather";

export interface OfficeDeps {
  now(): Date;
  fetch: typeof fetch;
  settings(): OfficePrefs;
  saveSettings(partial: Partial<OfficePrefs>): void;
  tokens: TokenStore;
  remindersLoad(): Reminder[];
  remindersSave(items: Reminder[]): void;
  headsLoad(): string[];
  headsSave(ids: string[]): void;
  notesDir(): string;
  writeNote(fileName: string, body: string): void;
  listNotes(): NoteFile[];
  launchers(): OfficeLauncher[];
  openPath(target: string): Promise<string>;
  orders(): OrderSource[];
  xaiKey(): Promise<string>;
  xaiSpend(): { spentUsd: number; capUsd: number };
  xaiNote(tokensIn: number, tokensOut: number): void;
  log(line: string): void;
}

function blank(speech = "", view: OfficeResult["view"] = null): OfficeResult {
  return { ok: true, speech, view, alert: null, dashboard: null, agenda: [], email: null, notes: [], dictate: false, reminders: [] };
}

export class OfficeService {
  private reminders: Reminder[];
  private fired: Set<string>;
  private dictating = false;
  private dictateLines: string[] = [];
  private agenda: AgendaEvent[] = [];
  private agendaAt = 0;
  private pendingAuth: { provider: OfficeProvider; verifier: string; state: string } | null = null;

  constructor(private readonly deps: OfficeDeps) {
    this.reminders = deps.remindersLoad();
    this.fired = new Set(deps.headsLoad());
  }

  status(): OfficeStatus {
    const prefs = this.deps.settings();
    return {
      google: { connected: false, account: "", clientId: prefs.googleClientId },
      microsoft: { connected: false, account: "", clientId: prefs.microsoftClientId },
      prefs,
      launchers: this.deps.launchers(),
      reminders: pendingReminders(this.reminders),
      dictate: this.dictating,
      setup: { google: GOOGLE_SETUP, microsoft: MICROSOFT_SETUP },
    };
  }

  async statusLive(): Promise<OfficeStatus> {
    const base = this.status();
    const [google, microsoft] = await Promise.all([this.deps.tokens.get("google"), this.deps.tokens.get("microsoft")]);
    base.google.connected = Boolean(google?.accessToken);
    base.google.account = google?.account ?? "";
    base.microsoft.connected = Boolean(microsoft?.accessToken);
    base.microsoft.account = microsoft?.account ?? "";
    return base;
  }

  beginAuth(provider: OfficeProvider): { ok: true; url: string } | { ok: false; message: string } {
    const prefs = this.deps.settings();
    const clientId = provider === "google" ? prefs.googleClientId : prefs.microsoftClientId;
    if (!clientId.trim()) {
      return { ok: false, message: provider === "google" ? GOOGLE_SETUP : MICROSOFT_SETUP };
    }
    const pkce = createPkce();
    this.pendingAuth = { provider, verifier: pkce.verifier, state: pkce.state };
    return { ok: true, url: authorizeUrl(provider, clientId, pkce.challenge, pkce.state) };
  }

  authState(): string {
    return this.pendingAuth?.state ?? "";
  }

  async finishAuth(code: string): Promise<{ ok: boolean; message: string }> {
    const pending = this.pendingAuth;
    this.pendingAuth = null;
    if (!pending) return { ok: false, message: "Sign-in was not started from this window." };
    try {
      const prefs = this.deps.settings();
      const clientId = pending.provider === "google" ? prefs.googleClientId : prefs.microsoftClientId;
      const token = await exchangeAuthCode({
        provider: pending.provider,
        clientId,
        code,
        verifier: pending.verifier,
        fetchImpl: this.deps.fetch,
        now: this.deps.now().getTime(),
      });
      token.account = await this.accountLabel(pending.provider, token.accessToken);
      await this.deps.tokens.set(pending.provider, token);
      this.deps.log(`office ${pending.provider} connected`);
      return { ok: true, message: token.account ? `Connected ${token.account}` : "Connected" };
    } catch (error) {
      this.deps.log(redactOfficeLog(error instanceof Error ? error.message : "sign-in failed"));
      return { ok: false, message: "Sign-in did not finish. Nothing was saved." };
    }
  }

  async disconnect(provider: OfficeProvider): Promise<void> {
    await this.deps.tokens.clear(provider);
    this.deps.log(`office ${provider} disconnected`);
  }

  async handle(command: OfficeCommand): Promise<OfficeResult> {
    if (this.dictating && command.type !== "dictate-line" && command.type !== "dictate-stop" && command.type !== "dictate-start") {
      await this.flushDictate();
    }
    try {
      return await this.dispatch(command);
    } catch (error) {
      this.deps.log(redactOfficeLog(error instanceof Error ? error.message : "office failed"));
      return { ...blank("That didn't go through. Nothing was changed."), ok: false };
    }
  }

  async tick(): Promise<OfficeAlert[]> {
    const now = this.deps.now();
    const alerts: OfficeAlert[] = [];
    const due = dueReminders(this.reminders, now);
    if (due.length) {
      this.reminders = markFired(this.reminders, due.map((item) => item.id));
      this.deps.remindersSave(this.reminders);
      for (const item of due) {
        alerts.push({
          kind: item.kind,
          title: item.kind === "timer" ? "Timer" : "Reminder",
          body: item.text || "Timer",
        });
      }
    }
    const events = await this.agendaCached();
    const lead = this.deps.settings().meetingLeadMin;
    const heads = upcomingHeadsUp(events, now, lead, this.fired);
    if (heads.length) {
      for (const event of heads) this.fired.add(event.id);
      this.deps.headsSave([...this.fired].slice(-400));
      for (const event of heads) {
        const mins = Math.max(1, Math.round((new Date(event.start).getTime() - now.getTime()) / 60_000));
        alerts.push({ kind: "meeting", title: `In ${mins} min`, body: event.title });
      }
    }
    return alerts;
  }

  private async dispatch(command: OfficeCommand): Promise<OfficeResult> {
    if (command.type === "agenda") {
      const agenda = await this.agendaCached(true);
      const connected = await this.anyCalendar();
      const speech = connected ? agendaSpeech(agenda) : "Calendar isn't connected yet. Open Accounts and I'll show you what to create.";
      return { ...blank(speech, "agenda"), agenda, reminders: pendingReminders(this.reminders) };
    }
    if (command.type === "dashboard") {
      const dashboard = await this.dashboard();
      const weather = dashboard.weather.tempF == null ? "Weather is offline." : `${dashboard.weather.tempF} degrees and ${dashboard.weather.summary.toLowerCase()} in ${dashboard.weather.label}.`;
      const rate = dashboard.rate.yield == null ? "" : ` The 10-year is ${dashboard.rate.yield.toFixed(2)}.`;
      return { ...blank(`${weather}${rate}`, "dashboard"), dashboard, reminders: pendingReminders(this.reminders) };
    }
    if (command.type === "email") {
      const email = await this.triage();
      return { ...blank(emailSpeech(email), "email"), email };
    }
    if (command.type === "reminder" || command.type === "timer") {
      const now = this.deps.now();
      const item: Reminder =
        command.type === "timer"
          ? {
              id: `t${now.getTime()}`,
              kind: "timer",
              text: command.label || "Timer",
              at: new Date(now.getTime() + command.minutes * 60_000).toISOString(),
              createdAt: now.toISOString(),
              fired: false,
            }
          : { id: `r${now.getTime()}`, kind: "reminder", text: command.text, at: command.at, createdAt: now.toISOString(), fired: false };
      if (command.type === "timer" && (!command.minutes || command.minutes > 24 * 60)) return blank("Say a timer under a day, like 10 minutes.");
      this.reminders = addReminder(this.reminders, item);
      this.deps.remindersSave(this.reminders);
      return { ...blank(reminderSpeech(item)), reminders: pendingReminders(this.reminders) };
    }
    if (command.type === "reminders-list") {
      return { ...blank(describeReminders(this.reminders)), reminders: pendingReminders(this.reminders) };
    }
    if (command.type === "reminder-cancel") {
      const result = cancelReminders(this.reminders, command.query);
      this.reminders = result.next;
      this.deps.remindersSave(this.reminders);
      const speech = result.removed.length ? `Cancelled ${result.removed.length}.` : "I didn't find that reminder.";
      return { ...blank(speech), reminders: pendingReminders(this.reminders) };
    }
    if (command.type === "lead") {
      this.deps.saveSettings({ ...this.deps.settings(), meetingLeadMin: command.minutes });
      return blank(`Meeting heads-up is ${command.minutes} minutes.`);
    }
    if (command.type === "note") return this.saveNote(command.text);
    if (command.type === "dictate-start") {
      this.dictating = true;
      this.dictateLines = [];
      return { ...blank("I'm taking the note. Say save the note when you're done."), dictate: true };
    }
    if (command.type === "dictate-line") {
      this.dictating = true;
      this.dictateLines.push(command.text);
      return { ...blank(""), dictate: true };
    }
    if (command.type === "dictate-stop") return this.flushDictate();
    if (command.type === "notes-list") {
      const notes = this.safeNotes();
      const speech = notes.length ? `You have ${notes.length} note${notes.length === 1 ? "" : "s"}.` : "No notes yet.";
      return { ...blank(speech, "notes"), notes };
    }
    if (command.type === "open") return this.open(command.query);
    if (command.type === "accounts") return { ...blank("Accounts are open."), view: "accounts" };
    return blank("");
  }

  private async flushDictate(): Promise<OfficeResult> {
    const text = this.dictateLines.join(" ").trim();
    this.dictating = false;
    this.dictateLines = [];
    if (!text) return { ...blank("No note to save."), dictate: false };
    return this.saveNote(text);
  }

  private saveNote(text: string): OfficeResult {
    try {
      const doc = noteDocument(text, this.deps.now());
      this.deps.writeNote(doc.fileName, doc.body);
      const notes = this.safeNotes();
      return { ...blank(`Saved “${doc.title}”.`, "notes"), notes, dictate: false };
    } catch {
      return { ...blank("I couldn't save the note. Check the OneDrive folder in Accounts."), ok: false, view: "notes" };
    }
  }

  private safeNotes(): NoteFile[] {
    try {
      return this.deps.listNotes();
    } catch {
      return [];
    }
  }

  private async open(query: string): Promise<OfficeResult> {
    const list = this.deps.launchers();
    const plan = planLaunch(query, list);
    if (!plan.ok) return { ...blank(plan.speech, "accounts"), ok: false };
    const allowed = launchAllowed(plan.launcher, list);
    if (!allowed.ok) return { ...blank(allowed.reason), ok: false };
    const error = await this.deps.openPath(plan.launcher.target);
    if (error) return { ...blank(`I couldn't open ${plan.launcher.label}.`), ok: false };
    return blank(`Opening ${plan.launcher.label}.`);
  }

  private async dashboard(): Promise<DashboardModel> {
    const prefs = this.deps.settings();
    const [weather, rate] = await Promise.all([
      loadWeather({ label: prefs.weatherLabel, lat: prefs.weatherLat, lon: prefs.weatherLon, fetchImpl: this.deps.fetch }),
      loadTenYear(this.deps.fetch),
    ]);
    const board = deskOrders(this.deps.orders());
    return { weather, rate, orders: board.orders, connect: board.connect };
  }

  private async anyCalendar(): Promise<boolean> {
    const [google, microsoft] = await Promise.all([this.deps.tokens.get("google"), this.deps.tokens.get("microsoft")]);
    return Boolean(google?.accessToken || microsoft?.accessToken);
  }

  private async agendaCached(force = false): Promise<AgendaEvent[]> {
    if (!force && this.agendaAt && this.deps.now().getTime() - this.agendaAt < 5 * 60_000) return this.agenda;
    const groups: AgendaEvent[][] = [];
    for (const provider of ["google", "microsoft"] as const) {
      const account = await this.freshAccount(provider);
      if (!account) continue;
      try {
        groups.push(await fetchProviderAgenda(provider, account, this.deps.now(), this.deps.fetch));
      } catch (error) {
        this.deps.log(redactOfficeLog(`${provider} calendar unavailable`));
        void error;
      }
    }
    this.agenda = mergeAgenda(groups);
    this.agendaAt = this.deps.now().getTime();
    return this.agenda;
  }

  private async triage(): Promise<EmailTriage> {
    const mails = [];
    const google = await this.freshAccount("google");
    const microsoft = await this.freshAccount("microsoft");
    if (!google && !microsoft) {
      return triageView([], 0, "heuristic", "Gmail and Outlook are not connected.");
    }
    if (google) {
      try {
        const ids = parseGmailList(await mailGet(gmailListUrl(), google.accessToken, this.deps.fetch));
        for (const id of ids) {
          const message = parseGmailMessage(await mailGet(gmailMessageUrl(id), google.accessToken, this.deps.fetch));
          if (message) mails.push(message);
        }
      } catch {
        this.deps.log("gmail list failed");
      }
    }
    if (microsoft) {
      try {
        mails.push(...parseGraphMessages(await mailGet(graphUnreadUrl(), microsoft.accessToken, this.deps.fetch)));
      } catch {
        this.deps.log("outlook list failed");
      }
    }
    const heuristic = fallbackTriage(mails);
    const spend = this.deps.xaiSpend();
    const key = (await this.deps.xaiKey()).trim();
    if (!key || !underCap(spend.spentUsd, spend.capUsd) || !mails.length) {
      const note = !key ? "Using the keyword check. The xAI key is not saved." : !underCap(spend.spentUsd, spend.capUsd) ? "Using the keyword check. The monthly cap is reached." : "";
      return triageView(heuristic, mails.length, "heuristic", note || (mails.length ? "" : "No unread mail."));
    }
    const prompt = triagePrompt(mails);
    const chat = await xaiChat({
      apiKey: key,
      system: prompt.system,
      user: prompt.user,
      fetchImpl: this.deps.fetch,
      spentUsd: spend.spentUsd,
      capUsd: spend.capUsd,
    });
    if (chat.tokensIn || chat.tokensOut) this.deps.xaiNote(chat.tokensIn, chat.tokensOut);
    const parsed = chat.text ? parseTriage(chat.text, mails) : null;
    if (!parsed || chat.skipped) {
      return triageView(heuristic, mails.length, "heuristic", chat.skipped === "cap" ? "Using the keyword check. The monthly cap is reached." : "Using the keyword check.");
    }
    return triageView(parsed, mails.length, "grok-4.3", "");
  }

  private async freshAccount(provider: OfficeProvider): Promise<StoredAccount | null> {
    const current = await this.deps.tokens.get(provider);
    if (!current?.accessToken) return null;
    if (current.expiresAt - this.deps.now().getTime() > 60_000) return current;
    if (!current.refreshToken) return current;
    const prefs = this.deps.settings();
    const clientId = provider === "google" ? prefs.googleClientId : prefs.microsoftClientId;
    try {
      const next = await refreshAccess({
        provider,
        clientId,
        refreshToken: current.refreshToken,
        fetchImpl: this.deps.fetch,
        now: this.deps.now().getTime(),
        account: current.account,
      });
      await this.deps.tokens.set(provider, next);
      return next;
    } catch {
      this.deps.log(`${provider} refresh failed`);
      return current;
    }
  }

  private async accountLabel(provider: OfficeProvider, accessToken: string): Promise<string> {
    try {
      if (provider === "google") {
        const body = (await mailGet(gmailProfileUrl(), accessToken, this.deps.fetch)) as { emailAddress?: string };
        return body.emailAddress?.trim() ?? "";
      }
      const body = (await mailGet(graphMeUrl(), accessToken, this.deps.fetch)) as { mail?: string; userPrincipalName?: string };
      return (body.mail || body.userPrincipalName || "").trim();
    } catch {
      return "";
    }
  }
}

export function headsUpSpeech(title: string, minutes: number): string {
  return `${title} in ${minutes} minutes.`;
}

export function clockLabel(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  return formatWhen(date);
}
