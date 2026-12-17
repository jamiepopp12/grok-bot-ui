import { isHangupButton, isStartVoiceChat } from "./buttons";
import { isReturnToCall } from "./call-signals";
import type { SecretaryAction } from "./machine";
import { splitTransferDrive, markTransferStep, type TransferRace } from "./race";
import { bestSidebarButton } from "./sidebar";

export interface UiaSnapshot {
  startName: string;
  hangupName: string;
  connecting?: boolean;
  /** Present when the test or host already listed sidebar buttons. */
  buttons?: string[];
}

export interface UiaPort {
  focus(): Promise<{ ok: boolean }>;
  snapshot(): Promise<UiaSnapshot>;
  clickStart(): Promise<{ ok: boolean; name?: string }>;
  clickHangup(): Promise<{ ok: boolean; name?: string; error?: string }>;
  /** Return to the live call when Hang up is not mounted because another chat is showing. */
  clickReturn?(): Promise<{ ok: boolean; name?: string }>;
  /** Restore a minimized Grok Bot so its web tree exists, then put Popp Bot back on top. */
  ensureGrokReady?(): Promise<{ ok: boolean }>;
  clickSidebar(queries: string[]): Promise<{ ok: boolean; name?: string }>;
  wait(ms: number): Promise<void>;
}

export interface DriveReport {
  ok: boolean;
  clicks: string[];
  error?: string;
}

const ALLOWED = new Set(["focus", "select-sidebar", "start-voice-chat", "hang-up", "set-avatar"]);

/** Drop anything that is not a call or sidebar click. The host never types or presses Send. */
export function parseActions(value: unknown): SecretaryAction[] {
  if (!Array.isArray(value)) return [];
  const actions: SecretaryAction[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const type = (item as { type?: unknown }).type;
    if (typeof type !== "string" || !ALLOWED.has(type)) continue;
    if (type === "focus" || type === "start-voice-chat" || type === "hang-up") {
      actions.push({ type });
      continue;
    }
    if (type === "set-avatar") {
      const botId = (item as { botId?: unknown }).botId;
      if (typeof botId === "string" && botId.trim()) actions.push({ type, botId: botId.trim() });
      continue;
    }
    const queries = (item as { queries?: unknown }).queries;
    if (!Array.isArray(queries)) continue;
    const names = queries.filter((query): query is string => typeof query === "string" && query.trim().length > 0);
    if (!names.length) continue;
    actions.push({ type: "select-sidebar", queries: names.slice(0, 12).map((query) => query.trim().slice(0, 80)) });
  }
  return actions;
}

async function waitFor(port: UiaPort, ready: (snap: UiaSnapshot) => boolean, tries = 8): Promise<UiaSnapshot | null> {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const snap = await port.snapshot();
    if (ready(snap)) return snap;
    await port.wait(200);
  }
  return null;
}

/**
 * Run one batch of secretary actions. Clicks are only Start voice chat, Hang up,
 * and a sidebar bot chosen by prefix. Send message is refused.
 */
/** A bot opened by grokbot:// does not need a sidebar click. Offscreen buttons cannot cause sidebar-miss. */
export function withoutSidebar(actions: SecretaryAction[], deepLink: boolean): SecretaryAction[] {
  if (!deepLink) return actions;
  return actions.filter((action) => action.type !== "select-sidebar");
}

export interface DeepLinkOpen {
  ok: boolean;
  started: boolean;
}

/** The grokbot:// link switched the chat only when a Grok window title names that bot. */
export function deepLinkSwitched(titles: string[], botName: string): boolean {
  const want = botName.trim().toLowerCase();
  if (!want) return false;
  return titles.some((title) => {
    const name = title.trim().toLowerCase();
    if (!name || name === "grok bot" || name === "voice chat") return false;
    if (name === want) return true;
    return name.startsWith(`${want} `) || name.startsWith(`${want}-`) || name.startsWith(`${want},`);
  });
}

/**
 * The chat link is opened whenever the bot has one, including while the probe is active.
 * The sidebar click is dropped only after that open succeeds. Start voice chat is dropped
 * when summon already pressed Call.
 */
export function planTransferDrive(actions: SecretaryAction[], opened: DeepLinkOpen | null): SecretaryAction[] {
  if (!opened?.ok) return actions;
  const next = withoutSidebar(actions, true);
  if (!opened.started) return next;
  return next.filter((action) => action.type !== "start-voice-chat");
}

/** Offscreen sidebar buttons still have Invoke. Scroll them into view when the pattern exists. */
export function offscreenSidebarPlan(offscreen: boolean, canScroll: boolean): "invoke" | "scroll-then-invoke" {
  if (offscreen && canScroll) return "scroll-then-invoke";
  return "invoke";
}

function callControlsGone(snap: UiaSnapshot): boolean {
  return !isHangupButton(snap.hangupName) && !isReturnToCall(snap.hangupName);
}

export async function driveCall(
  actions: SecretaryAction[],
  port: UiaPort,
  race: TransferRace | null = null,
  now: () => number = Date.now,
  options: { skipSidebar?: boolean } = {},
): Promise<DriveReport> {
  const split = splitTransferDrive(actions);
  const batches = split.first.length ? [split.first, split.later] : [actions];
  const clicks: string[] = [];
  for (const batch of batches) {
    for (const action of batch) {
      if (action.type === "set-avatar") continue;
      if (action.type === "focus") {
        const focused = await port.focus();
        if (!focused.ok) return { ok: false, clicks, error: "no_window" };
        clicks.push("focus");
        if (race) Object.assign(race, markTransferStep(race, "focus", now()));
        continue;
      }
      if (action.type === "hang-up") {
        let hit = await port.clickHangup();
        if (hit.error === "call-still-live") return { ok: false, clicks, error: "call-still-live" };
        if (!hit.ok) {
          clicks.push("hang-up-absent");
          if (port.ensureGrokReady) await port.ensureGrokReady();
          hit = await port.clickHangup();
          if (hit.error === "call-still-live") return { ok: false, clicks, error: "call-still-live" };
          if (!hit.ok) {
            const snap = await port.snapshot();
            if (isHangupButton(snap.hangupName) || isReturnToCall(snap.hangupName)) return { ok: false, clicks, error: "hang-up-absent" };
            continue;
          }
        }
        if (!isHangupButton(hit.name ?? "")) return { ok: false, clicks, error: "hang-up-failed" };
        clicks.push("hang-up");
        if (race) Object.assign(race, markTransferStep(race, "hang-up", now()));
        const ended = await waitFor(port, callControlsGone, 15);
        if (!ended) return { ok: false, clicks, error: "call-still-live" };
        continue;
      }
      if (action.type === "select-sidebar") {
        if (options.skipSidebar) continue;
        const hit = await port.clickSidebar(action.queries);
        if (!hit.ok || !hit.name) return { ok: false, clicks, error: "sidebar-miss" };
        if (!bestSidebarButton([hit.name], action.queries)) return { ok: false, clicks, error: "sidebar-miss" };
        clicks.push(`sidebar:${hit.name}`);
        await port.wait(250);
        continue;
      }
      const ready = await waitFor(port, (snap) => isStartVoiceChat(snap.startName));
      if (!ready) return { ok: false, clicks, error: "start-not-available" };
      const hit = await port.clickStart();
      const name = hit.name || ready.startName;
      if (!hit.ok || !isStartVoiceChat(name)) return { ok: false, clicks, error: "start-not-available" };
      clicks.push("start-voice-chat");
      if (race) Object.assign(race, markTransferStep(race, "start-voice-chat", now()));
    }
  }
  return { ok: true, clicks };
}
