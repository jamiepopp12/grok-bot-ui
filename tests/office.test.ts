import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { localIntent } from "../src/secretary/intent";
import { agendaSpeech, mergeAgenda, parseGoogleEvents, parseGraphEvents, upcomingHeadsUp } from "../src/office/calendar";
import { emailSpeech, fallbackTriage, MAIL_HTTP_METHOD, parseGmailMessage, parseGraphMessages, parseTriage, triagePrompt } from "../src/office/email";
import { hearDeskLine } from "../src/office/hear";
import { parseOfficeIntent } from "../src/office/intent";
import { effectiveLaunchers, launchAllowed, launchersFromShortcuts, planLaunch, quoteFolderCandidates, suggestedLaunchers } from "../src/office/launch";
import { noteDocument, resolveNotesDir } from "../src/office/notes";
import { GOOGLE_SCOPES, MICROSOFT_SCOPES, createPkce, parseOAuthCallback, redactOfficeLog, scopesAreReadOnly } from "../src/office/oauth";
import { deskOrders, loadTenYear } from "../src/office/orders";
import { cancelReminders, describeReminders, dueReminders } from "../src/office/reminders";
import { OfficeService, type OfficeDeps } from "../src/office/service";
import { GOOGLE_SETUP, MICROSOFT_SETUP } from "../src/office/setup";
import { parseWhen, zonedParts } from "../src/office/time";
import type { OfficeLauncher } from "../src/core/types";
import type { NoteFile, OfficePrefs, OrderSource, Reminder, StoredAccount } from "../src/office/types";
import { parseOpenMeteo, weatherOffline } from "../src/office/weather";
import { redactSecrets } from "../src/core/errors";

const NOW = new Date("2026-12-15T15:00:00.000Z");

function prefs(partial: Partial<OfficePrefs> = {}): OfficePrefs {
  return {
    meetingLeadMin: 10,
    weatherLabel: "ChampionsGate / Celebration",
    weatherLat: 28.29,
    weatherLon: -81.58,
    notesDir: "",
    googleClientId: "",
    microsoftClientId: "",
    launchers: [],
    ...partial,
  };
}

function memory(overrides: Partial<OfficeDeps> = {}): OfficeDeps & { logs: string[]; notes: Map<string, string>; tokens: Map<string, StoredAccount>; reminders: Reminder[] } {
  const logs: string[] = [];
  const notes = new Map<string, string>();
  const tokens = new Map<string, StoredAccount>();
  let reminders: Reminder[] = [];
  let heads: string[] = [];
  let settings = prefs();
  const deps: OfficeDeps & { logs: string[]; notes: Map<string, string>; tokens: Map<string, StoredAccount>; reminders: Reminder[] } = {
    logs,
    notes,
    tokens,
    get reminders() {
      return reminders;
    },
    now: () => NOW,
    fetch: async () => new Response("offline", { status: 503 }),
    settings: () => settings,
    saveSettings(next) {
      settings = next;
    },
    tokens: {
      async get(provider) {
        return tokens.get(provider) ?? null;
      },
      async set(provider, token) {
        tokens.set(provider, token);
      },
      async clear(provider) {
        tokens.delete(provider);
      },
    },
    remindersLoad: () => reminders,
    remindersSave(items) {
      reminders = items;
    },
    headsLoad: () => heads,
    headsSave(ids) {
      heads = ids;
    },
    notesDir: () => "C:/Users/Jamie/OneDrive/Popp Bot Notes",
    writeNote(fileName, body) {
      notes.set(fileName, body);
    },
    listNotes(): NoteFile[] {
      return [...notes.entries()].map(([name, body]) => ({ name, title: body.match(/^#\s+(.+)$/m)?.[1] ?? name, at: "", preview: body.slice(0, 80) }));
    },
    launchers: () => settings.launchers.length ? settings.launchers : suggestedLaunchers(),
    async openPath() {
      return "";
    },
    orders: () => [],
    async xaiKey() {
      return "";
    },
    xaiSpend: () => ({ spentUsd: 0, capUsd: 5 }),
    xaiNote() {
      return;
    },
    log(line) {
      logs.push(line);
    },
    ...overrides,
  };
  return deps;
}

describe("office intents", () => {
  it("parses the desk phrases and leaves transfers alone", () => {
    expect(parseOfficeIntent("what's on my calendar", NOW)?.type).toBe("agenda");
    expect(parseOfficeIntent("Popp Bot, today's agenda", NOW)?.type).toBe("agenda");
    expect(parseOfficeIntent("what's important in my email?", NOW)?.type).toBe("email");
    expect(parseOfficeIntent("show the dashboard", NOW)?.type).toBe("dashboard");
    expect(parseOfficeIntent("set a 10 minute timer", NOW)).toMatchObject({ type: "timer", minutes: 10 });
    expect(parseOfficeIntent("set a timer for 2 hours", NOW)).toMatchObject({ type: "timer", minutes: 120 });
    expect(parseOfficeIntent("take a note the glaze cracked", NOW)).toMatchObject({ type: "note", text: "the glaze cracked" });
    expect(parseOfficeIntent("open Bambu Studio", NOW)).toMatchObject({ type: "open", query: "bambu studio" });
    expect(parseOfficeIntent("open my quote folder", NOW)).toMatchObject({ type: "open", query: "quote" });
    expect(parseOfficeIntent("set meeting heads-up to 15 minutes", NOW)).toMatchObject({ type: "lead", minutes: 15 });
    expect(parseOfficeIntent("transfer to Homer", NOW)).toBeNull();
    expect(parseOfficeIntent("talk to Marge", NOW)).toBeNull();
    expect(parseOfficeIntent("hang up", NOW)).toBeNull();
    expect(parseOfficeIntent("message Comic Book Guy", NOW)).toBeNull();
  });

  it("keeps talk to Marge on the transfer path", () => {
    const heard = hearDeskLine("talk to Marge", "calling", { now: NOW });
    expect(heard.kind).toBe("secretary");
    if (heard.kind === "secretary") expect(heard.intent).toEqual({ type: "transfer", botId: "marge", botName: "Marge" });
    expect(localIntent("talk to Marge")).toEqual({ type: "transfer", botId: "marge", botName: "Marge" });
    expect(hearDeskLine("remind me at 3 to call Bob", "calling", { now: NOW }).kind).toBe("office");
    expect(hearDeskLine("Popp Bot", "idle", { now: NOW }).kind).toBe("wake");
    expect(hearDeskLine("Popp Bot what's on my calendar", "idle", { now: NOW })).toMatchObject({ kind: "office", command: { type: "agenda" } });
  });
});

describe("reminders and timers", () => {
  it("stores a 3 pm reminder, lists it, and cancels it", async () => {
    const when = parseWhen("3", NOW);
    expect(when).toBeTruthy();
    expect(zonedParts(when!).hour).toBe(15);
    const deps = memory();
    const office = new OfficeService(deps);
    const made = await office.handle({ type: "reminder", at: when!.toISOString(), text: "call Bob" });
    expect(made.speech).toMatch(/call Bob/i);
    expect(deps.reminders).toHaveLength(1);
    const restarted = new OfficeService(deps);
    const listed = await restarted.handle({ type: "reminders-list" });
    expect(listed.speech).toMatch(/call Bob/);
    const due = dueReminders(deps.reminders, new Date(when!.getTime() + 1000));
    expect(due).toHaveLength(1);
    const cancelled = await restarted.handle({ type: "reminder-cancel", query: "bob" });
    expect(cancelled.speech).toMatch(/Cancelled 1/);
    expect(describeReminders(deps.reminders)).toMatch(/no reminders/i);
    const timer = await restarted.handle({ type: "timer", minutes: 10, label: "Timer" });
    expect(timer.speech).toMatch(/Timer set/);
    expect(cancelReminders(deps.reminders, "timer").removed).toHaveLength(1);
  });

  it("fires a due timer once across a restart", async () => {
    const deps = memory();
    const office = new OfficeService(deps);
    await office.handle({ type: "timer", minutes: 10, label: "kiln" });
    const row = deps.reminders[0];
    if (row) row.at = new Date(NOW.getTime() - 1000).toISOString();
    const again = new OfficeService(deps);
    const alerts = await again.tick();
    expect(alerts.map((alert) => alert.kind)).toEqual(["timer"]);
    expect(await again.tick()).toEqual([]);
  });
});

describe("calendar", () => {
  it("merges today and raises a heads-up inside the lead window", () => {
    const google = parseGoogleEvents({
      items: [{ id: "1", summary: "Kiln load", start: { dateTime: "2026-12-15T16:00:00Z" }, end: { dateTime: "2026-12-15T16:30:00Z" } }],
    });
    const outlook = parseGraphEvents({
      value: [{ id: "2", subject: "Pickup", start: { dateTime: "2026-12-15T21:00:00Z" }, end: { dateTime: "2026-12-15T21:30:00Z" }, isAllDay: false }],
    });
    const events = mergeAgenda([google, outlook, google]);
    expect(events).toHaveLength(2);
    const soon = upcomingHeadsUp(events, new Date("2026-12-15T15:52:00Z"), 10, new Set());
    expect(soon.map((event) => event.title)).toEqual(["Kiln load"]);
    expect(upcomingHeadsUp(events, new Date("2026-12-15T15:52:00Z"), 10, new Set(["g:1"]))).toEqual([]);
    expect(agendaSpeech(events)).toMatch(/Kiln load/);
  });
});

describe("email triage", () => {
  it("reads with GET only and falls back when the model is capped", async () => {
    expect(MAIL_HTTP_METHOD).toBe("GET");
    const source = readFileSync(new URL("../src/office/email.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/method:\s*"POST"|method:\s*"PATCH"|method:\s*"DELETE"/);
    expect(source.match(/method:/g)).toEqual(["method:"]);
    expect(source).not.toMatch(/Mail\.Send|messages\/send/);
    const gmail = parseGmailMessage({
      id: "abc",
      snippet: "Please review the invoice today",
      payload: { headers: [{ name: "From", value: "Bob <bob@example.com>" }, { name: "Subject", value: "Invoice 14" }] },
    });
    const outlook = parseGraphMessages({
      value: [{ id: "z", subject: "Newsletter", from: { emailAddress: { name: "Shop" } }, bodyPreview: "New colors", importance: "normal" }],
    });
    const items = fallbackTriage([gmail!, ...outlook]);
    expect(items.find((item) => item.subject.startsWith("Invoice"))?.needs).toBe(true);
    expect(items.find((item) => item.subject === "Newsletter")?.needs).toBe(false);
    const prompt = triagePrompt([gmail!]);
    expect(prompt.system).toMatch(/Never suggest sending/);
    expect(prompt.system).toMatch(/grok|JSON/);
    const judged = parseTriage('{"needs":[{"id":"g:abc","reason":"Invoice"}]}', [gmail!]);
    expect(judged?.[0]?.needs).toBe(true);
    expect(parseTriage("nope", [gmail!])).toBeNull();
    expect(emailSpeech({ items, unread: 2, judgedBy: "heuristic", note: "" })).toMatch(/Invoice 14/);
    const models: string[] = [];
    const deps = memory({
      async xaiKey() {
        return "xai-test-key";
      },
      async fetch(input, init) {
        const url = String(input);
        if (url.includes("/messages/")) {
          return new Response(JSON.stringify({ id: "abc", snippet: "hello", payload: { headers: [{ name: "From", value: "Ada" }, { name: "Subject", value: "Lunch" }] } }), { status: 200 });
        }
        if (url.includes("/messages")) return new Response(JSON.stringify({ messages: [{ id: "abc" }] }), { status: 200 });
        if (url.includes("api.x.ai")) {
          models.push((JSON.parse(String(init?.body)) as { model?: string }).model ?? "");
          return new Response("nope", { status: 503 });
        }
        return new Response("no", { status: 404 });
      },
    });
    await deps.tokens.set("google", { accessToken: "tok", refreshToken: "", expiresAt: NOW.getTime() + 999999, scope: "", account: "ada@example.com" });
    const triaged = await new OfficeService(deps).handle({ type: "email" });
    expect(models).toEqual(["grok-4.3"]);
    expect(triaged.email?.judgedBy).toBe("heuristic");
    expect(deps.logs.join(" ")).not.toMatch(/xai-test-key|tok/);
    expect(GOOGLE_SCOPES.join(" ")).not.toMatch(/send|modify/);
    expect(MICROSOFT_SCOPES.join(" ")).not.toMatch(/Mail\.Send|ReadWrite/);
    expect(scopesAreReadOnly("google")).toBe(true);
    expect(scopesAreReadOnly("microsoft")).toBe(true);
  });
});

describe("notes, launch, dashboard", () => {
  it("writes a markdown note under OneDrive", async () => {
    expect(resolveNotesDir(prefs(), "C:\\Users\\Jamie")).toBe("C:\\Users\\Jamie\\OneDrive\\Popp Bot Notes");
    const doc = noteDocument("the glaze cracked", NOW);
    expect(doc.fileName.endsWith(".md")).toBe(true);
    expect(doc.body).toMatch(/^# /);
    const deps = memory();
    const office = new OfficeService(deps);
    await office.handle({ type: "dictate-start" });
    await office.handle({ type: "dictate-line", text: "left ear" });
    const saved = await office.handle({ type: "dictate-stop" });
    expect(saved.speech).toMatch(/Saved/);
    expect(deps.notes.size).toBe(1);
  });

  it("opens only an allowlisted path and refuses a shell", () => {
    const discovered = launchersFromShortcuts([{ name: "Bambu Studio", fullPath: "C:\\Program Files\\Bambu Studio\\bambu-studio.exe" }]);
    const list = effectiveLaunchers([], [...discovered, { id: "quotes", label: "Quotes", kind: "folder", target: "C:\\Users\\Jamie\\OneDrive\\Quotes" }]);
    expect(planLaunch("bambu studio", list).ok).toBe(true);
    expect(planLaunch("quote", list).ok).toBe(true);
    expect(planLaunch("cmd", list).ok).toBe(false);
    const shell: OfficeLauncher = { id: "bad", label: "Command", kind: "app", target: "C:\\Windows\\System32\\cmd.exe" };
    expect(launchAllowed(shell, [shell]).ok).toBe(false);
    expect(quoteFolderCandidates("C:\\Users\\Jamie")[0]).toMatch(/Quotes/);
    const opened: string[] = [];
    const deps = memory({
      launchers: () => list,
      async openPath(target) {
        opened.push(target);
        return "";
      },
    });
    return new OfficeService(deps).handle({ type: "open", query: "bambu studio" }).then((result) => {
      expect(result.speech).toMatch(/Opening Bambu Studio/);
      expect(opened[0]).toMatch(/bambu-studio.exe/);
    });
  });

  it("shows orders, weather, and the 10-year, and hides scan alerts", async () => {
    const sources: OrderSource[] = [
      { id: "etsy", name: "Etsy", kind: "etsy", phase: "ok", items: [
        { id: "1", type: "order", title: "Order 88 · Ada", at: "2026-12-15T14:00:00Z", shop: "Popp Custom Creations" },
        { id: "2", type: "review", title: "New review", at: "2026-12-15T14:00:00Z" },
      ] },
      { id: "ebay", name: "eBay", kind: "ebay", phase: "not_configured", items: [] },
      { id: "shopify", name: "Shopify", kind: "shopify", phase: "stub", items: [] },
      { id: "nws", name: "NWS alerts", kind: "weather", phase: "ok", items: [{ id: "w", type: "nws", title: "Tornado warning", at: "2026-12-15T14:00:00Z" }] },
    ];
    const board = deskOrders(sources);
    expect(board.orders.map((row) => row.title)).toEqual(["Order 88 · Ada"]);
    expect(board.connect.map((row) => row.name).sort()).toEqual(["Shopify", "eBay"]);
    expect(JSON.stringify(board)).not.toMatch(/Tornado/);
    expect(parseOpenMeteo({ current: { temperature_2m: 74.2, weather_code: 2 }, daily: { temperature_2m_max: [80], temperature_2m_min: [61], precipitation_probability_max: [20] } }, "ChampionsGate / Celebration")?.summary).toBe("Partly cloudy");
    expect(weatherOffline("ChampionsGate / Celebration", "Weather is offline.").tempF).toBeNull();
    const rate = await loadTenYear(async () => new Response("Date,10 Yr\n12/15/2026,4.18\n", { status: 200 }));
    expect(rate.yield).toBe(4.18);
    const failed = await loadTenYear(async () => {
      throw new Error("offline");
    });
    expect(failed.yield).toBeNull();
  });
});

describe("oauth", () => {
  it("uses PKCE and never logs a token", () => {
    const pkce = createPkce();
    expect(createHash("sha256").update(pkce.verifier).digest("base64url")).toBe(pkce.challenge);
    expect(parseOAuthCallback(`?code=secret-code&state=${pkce.state}`, pkce.state)).toEqual({ ok: true, code: "secret-code" });
    expect(parseOAuthCallback("?code=secret-code&state=other", pkce.state).ok).toBe(false);
    const line = redactOfficeLog("access_token=ya29.secret Bearer ya29.secret code=abc");
    expect(line).not.toMatch(/ya29/);
    expect(line).not.toMatch(/code=abc/);
    expect(redactSecrets(line)).not.toMatch(/ya29/);
    expect(GOOGLE_SETUP).toMatch(/47332/);
    expect(MICROSOFT_SETUP).toMatch(/Mail\.Read/);
    expect(MICROSOFT_SETUP).toMatch(/Do not add Mail\.Send/);
  });

  it("stores a token only through the token store", async () => {
    const deps = memory({
      settings: () => prefs({ googleClientId: "123.apps.googleusercontent.com" }),
      fetch: async (input, init) => {
        const url = String(input);
        if (url.includes("oauth2.googleapis.com/token")) {
          expect(init?.method).toBe("POST");
          return new Response(JSON.stringify({ access_token: "ya29.hidden", refresh_token: "rt", expires_in: 3600 }), { status: 200 });
        }
        if (url.includes("profile")) return new Response(JSON.stringify({ emailAddress: "jamie@example.com" }), { status: 200 });
        return new Response("no", { status: 404 });
      },
    });
    const office = new OfficeService(deps);
    const start = office.beginAuth("google");
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    const callback = parseOAuthCallback(`?code=abc&state=${office.authState()}`, office.authState());
    expect(callback.ok).toBe(true);
    if (!callback.ok) return;
    const done = await office.finishAuth(callback.code);
    expect(done.ok).toBe(true);
    expect(done.message).toMatch(/jamie@example.com/);
    expect(deps.logs.join(" ")).not.toMatch(/ya29|refresh/);
    await office.disconnect("google");
    expect(await deps.tokens.get("google")).toBeNull();
  });
});
