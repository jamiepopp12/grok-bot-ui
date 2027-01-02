import { isHangupButton, isStartVoiceChat } from "./buttons";
import { acceptedCallControl } from "./call-signals";
import { splitTransferDrive, markTransferStep, type TransferRace } from "./race";
import { bestSidebarButton } from "./sidebar";

/** One action the secretary host may perform. Never types text or presses Send. */
export type SecretaryAction =
  | { type: "focus" }
  | { type: "start-voice-chat" }
  | { type: "hang-up" }
  | { type: "click-end-and-chat" }
  | { type: "set-avatar"; botId: string }
  | { type: "select-sidebar"; queries: string[] };

export interface UiaSnapshot {
  startName: string;
  hangupName: string;
  returnName?: string;
  endChat?: boolean;
  connecting?: boolean;
  /** Present when the test or host already listed sidebar buttons. */
  buttons?: string[];
}

export interface UiaPort {
  focus(): Promise<{ ok: boolean }>;
  snapshot(): Promise<UiaSnapshot>;
  clickStart(): Promise<{ ok: boolean; name?: string }>;
  /** method "legacy" asks the host for LegacyIAccessible DoDefaultAction (hang-up retry fallback). Default is InvokePattern. */
  clickHangup(method?: "invoke" | "legacy"): Promise<{ ok: boolean; name?: string; error?: string }>;
  /** Click "End and chat" in the End chat modal. Sent directly to the host, never routed through clickStart. */
  clickEndAndChat?(): Promise<{ ok: boolean; name?: string; error?: string }>;
  /** Return to the live call when Hang up is not mounted because another chat is showing. */
  clickReturn?(): Promise<{ ok: boolean; name?: string }>;
  /** Restore a minimized Grok Bot so its web tree exists, then put Popp Bot back on top. */
  ensureGrokReady?(): Promise<{ ok: boolean }>;
  clickSidebar(queries: string[]): Promise<{ ok: boolean; name?: string }>;
  wait(ms: number): Promise<void>;
  log?(line: string): void;
}

export interface DriveReport {
  ok: boolean;
  clicks: string[];
  error?: string;
}

const ALLOWED = new Set(["focus", "select-sidebar", "start-voice-chat", "hang-up", "click-end-and-chat", "set-avatar"]);

/**
 * waitFor sleeps this long between snapshots (was 200 ms).
 * Tries are derived from the old time ceilings so a shorter step never shortens the ceiling.
 */
const WAIT_STEP_MS = 75;
const triesFor = (ceilingMs: number): number => Math.ceil(ceilingMs / WAIT_STEP_MS);
/** Old default: 8 tries x 200 ms = 1600 ms. Now 22 x 75 ms = 1650 ms. */
const DEFAULT_WAIT_TRIES = triesFor(1600);
/** Old hang-up wait: 15 tries x 200 ms = 3000 ms. Now 40 x 75 ms = 3000 ms. */
const CALL_ENDED_WAIT_TRIES = triesFor(3000);

/** "Return to the voice chat" (or that phrase plus a bot name). Uses the shared call-signals matcher. */
function isReturnToCall(name: string): boolean {
  return acceptedCallControl({ controlType: "Hyperlink", name }) === "return";
}

/** Drop anything that is not a call or sidebar click. The host never types or presses Send. */
export function parseActions(value: unknown): SecretaryAction[] {
  if (!Array.isArray(value)) return [];
  const actions: SecretaryAction[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const type = (item as { type?: unknown }).type;
    if (typeof type !== "string" || !ALLOWED.has(type)) continue;
    if (type === "focus" || type === "start-voice-chat" || type === "hang-up" || type === "click-end-and-chat") {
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

async function waitFor(
  port: UiaPort,
  ready: (snap: UiaSnapshot) => boolean,
  tries = DEFAULT_WAIT_TRIES,
): Promise<UiaSnapshot | null> {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const snap = await port.snapshot();
    if (ready(snap)) return snap;
    await port.wait(WAIT_STEP_MS);
  }
  return null;
}

/**
 * The deep link for a target, or null when the target has no chat URL.
 * A non-empty chatUrl is ALWAYS used. No probe, summon, or window-title state may veto it.
 */
export function deepLinkUrl(target: { chatUrl?: string | null } | null | undefined): string | null {
  const url = target?.chatUrl?.trim();
  return url ? url : null;
}

/** True when the transfer must open the target through its grokbot:// link. */
export function shouldDeepLink(target: { chatUrl?: string | null } | null | undefined): boolean {
  return deepLinkUrl(target) !== null;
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

/** The grokbot:// handler is registered for this user or for the machine. An unregistered protocol must not be opened. */
export function grokbotProtocolReady(present: { hkcu: boolean; hkcr: boolean }): boolean {
  return present.hkcu || present.hkcr;
}

/**
 * The chat link is always opened when the target has a chatUrl and grokbot:// is registered.
 * The sidebar step is stripped only when that open actually succeeded (opened.ok).
 * When the open did not run or failed, the sidebar click stays as the fallback.
 * Start voice chat is dropped when summon already pressed Call.
 * Grok Bot's top-level window title stays "Grok Bot", so a title change is not the signal.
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
  return !isHangupButton(snap.hangupName) && !isReturnToCall(snap.returnName ?? "") && !isReturnToCall(snap.hangupName);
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
      if (action.type === "click-end-and-chat") {
        // Sent straight to the host. Never routed through clickStart.
        const hit = port.clickEndAndChat ? await port.clickEndAndChat() : null;
        if (!hit || !hit.ok) return { ok: false, clicks, error: hit?.error ?? "end-and-chat-absent" };
        clicks.push("click-end-and-chat");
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
        const ended = await waitFor(port, callControlsGone, CALL_ENDED_WAIT_TRIES);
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
      let ready = await waitFor(port, (snap) => isStartVoiceChat(snap.startName) || snap.endChat === true);
      if (ready?.endChat === true && port.clickEndAndChat) {
        // fix36: the End chat modal is open. Clear it before looking for Start.
        await port.clickEndAndChat();
        ready = await waitFor(port, (snap) => isStartVoiceChat(snap.startName));
      }
      const hit = await port.clickStart();
      const name = hit.name || ready?.startName || "";
      if (!hit.ok || !isStartVoiceChat(name)) return { ok: false, clicks, error: "start-not-available" };
      clicks.push("start-voice-chat");
      if (race) Object.assign(race, markTransferStep(race, "start-voice-chat", now()));
    }
  }
  return { ok: true, clicks };
}
