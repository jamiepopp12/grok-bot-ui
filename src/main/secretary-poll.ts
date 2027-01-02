import type { GrokMuteState } from "../secretary/call-signals";
import { muteTogglePlan } from "../secretary/mute";
import type { RawHostResponse, UiaHost } from "./uia-host";

type Fields = Record<string, unknown>;
type MuteMethod = "invoke" | "click" | "fallback";

/**
 * Payload returned to the renderer for one secretary poll.
 * Defined here (not imported from the renderer) because tsconfig.main.json has no DOM types.
 * Must stay structurally identical to `SecretaryPoll` in src/renderer/bridge.ts.
 */
export interface SecretaryPollPayload {
  ok: boolean;
  startName: string;
  hangupName: string;
  endChat: boolean;
  connecting: boolean;
  windows: number;
  signals: string[];
  candidates: string[];
  titles?: string[] | undefined;
  note?: string | undefined;
  renderPeak: number;
  sessions: { name: string; peak: number; pid?: number }[];
  hangup: boolean;
  mute: GrokMuteState;
  muted: boolean | null;
  muteName: string;
  returnName: string;
  returnToCall?: boolean | undefined;
  endChatModal?: boolean | undefined;
  treeReady?: boolean | undefined;
  seq?: number | undefined;
  modalNames: string[];
}

/**
 * Merge the typed response and the unfiltered raw JSON, so 2.5.0 fields are readable
 * whether or not protocol.ts knows about them. Raw values win.
 */
function fieldsOf(response: RawHostResponse): Fields {
  return { ...(response as unknown as Fields), ...(response.raw ?? {}) };
}

function str(fields: Fields, key: string, max = 200): string {
  const value = fields[key];
  return typeof value === "string" ? value.slice(0, max) : "";
}

function optBool(fields: Fields, key: string): boolean | undefined {
  const value = fields[key];
  return typeof value === "boolean" ? value : undefined;
}

function optNum(fields: Fields, key: string): number | undefined {
  const value = fields[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function strList(fields: Fields, key: string, limit: number): string[] {
  const value = fields[key];
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.slice(0, 200))
    .slice(0, limit);
}

function sessionList(fields: Fields): { name: string; peak: number; pid?: number }[] {
  const value = fields.sessions;
  if (!Array.isArray(value)) return [];
  const rows: { name: string; peak: number; pid?: number }[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Fields;
    const peak = typeof row.peak === "number" && Number.isFinite(row.peak) ? row.peak : 0;
    const pid = typeof row.pid === "number" && Number.isFinite(row.pid) ? row.pid : undefined;
    const entry: { name: string; peak: number; pid?: number } = {
      name: typeof row.name === "string" ? row.name.slice(0, 200) : "",
      peak,
    };
    if (pid !== undefined) entry.pid = pid;
    rows.push(entry);
    if (rows.length >= 32) break;
  }
  return rows;
}

/** Explicit `mute` first, then the `muted` boolean, otherwise "unknown". */
function muteOf(fields: Fields): GrokMuteState {
  const mute = fields.mute;
  if (mute === "on" || mute === "off" || mute === "unknown") {
    if (mute !== "unknown") return mute;
    const muted = optBool(fields, "muted");
    return muted === undefined ? "unknown" : muted ? "on" : "off";
  }
  const muted = optBool(fields, "muted");
  if (muted === undefined) return "unknown";
  return muted ? "on" : "off";
}

function peakOf(audio: Fields): number {
  const peak = optNum(audio, "renderPeak") ?? 0;
  return Math.max(0, peak);
}

/**
 * Build the full SecretaryPoll payload from one UIA snapshot and one audio read.
 * All 2.5.0 fields are passed through, legacy fields stay exactly as before.
 */
export function buildSecretaryPollResult(snap: RawHostResponse, audio: RawHostResponse): SecretaryPollPayload {
  const s = fieldsOf(snap);
  const a = fieldsOf(audio);
  const renderPeak = peakOf(a);
  const sessions = sessionList(a);

  if (snap.ok !== true) {
    return {
      ok: false,
      startName: "",
      hangupName: "",
      endChat: false,
      connecting: false,
      windows: 0,
      signals: [],
      candidates: [],
      note: str(s, "error") || undefined,
      renderPeak,
      sessions,
      hangup: false,
      mute: "unknown",
      muted: null,
      muteName: "",
      returnName: "",
      returnToCall: false,
      endChatModal: false,
      treeReady: false,
      modalNames: [],
      seq: optNum(s, "seq"),
    };
  }

  const hangupName = str(s, "hangupName");
  const mute = muteOf(s);
  const muted = mute === "on" ? true : mute === "off" ? false : null;
  const note = str(s, "note");
  const titles = strList(s, "titles", 16);

  return {
    ok: true,
    startName: str(s, "startName"),
    hangupName,
    endChat: s.endChat === true,
    connecting: s.connecting === true,
    windows: optNum(s, "windows") ?? 0,
    signals: strList(s, "signals", 32),
    candidates: strList(s, "candidates", 64),
    titles: titles.length ? titles : undefined,
    note: note || undefined,
    renderPeak,
    sessions,
    hangup: optBool(s, "hangup") ?? hangupName !== "",
    mute,
    muted,
    muteName: str(s, "muteName"),
    returnName: str(s, "returnName"),
    returnToCall: optBool(s, "returnToCall"),
    endChatModal: optBool(s, "endChatModal"),
    treeReady: optBool(s, "treeReady"),
    seq: optNum(s, "seq"),
    modalNames: strList(s, "modalNames", 16),
  };
}

export interface GrokVolumeResult {
  ok: boolean;
  found: boolean;
  before: number;
  after: number;
  matched: number;
  error?: string;
}

/** Ask the UIA host to raise Grok's audio session volume to full. Never throws. */
export async function raiseGrokVolumeViaHost(
  uiaHost: UiaHost,
  log: (line: string) => void,
): Promise<GrokVolumeResult> {
  try {
    const response = await uiaHost.request({ cmd: "boost-volume", level: 1, excludePid: process.pid }, 15000);
    const raw = fieldsOf(response);
    const found = raw.found === true;
    const before = typeof response.before === "number" ? response.before : (optNum(raw, "before") ?? -1);
    const after = typeof response.after === "number" ? response.after : (optNum(raw, "after") ?? -1);
    const matched = optNum(raw, "matchedCount") ?? 0;
    log(`grok volume found=${found} before=${before} after=${after} matched=${matched}`);
    return { ok: response.ok === true, found, before, after, matched, error: response.error };
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    log(`grok volume found=false before=-1 after=-1 matched=0 error=${message}`);
    return { ok: false, found: false, before: -1, after: -1, matched: 0, error: message };
  }
}

/**
 * Set Grok's mute button to the wanted state.
 * Reads the snapshot, presses the toggle only when muteTogglePlan says so, and
 * uses `fallback` when the host is unavailable (not_windows), errors, or cannot
 * read a mute state (a blind toggle on an unknown state could flip the wrong way).
 */
export async function toggleGrokMuteViaHost(
  uiaHost: UiaHost,
  on: boolean,
  fallback: () => Promise<{ ok: boolean; method: MuteMethod }>,
  log: (line: string) => void,
): Promise<{ ok: boolean; method: MuteMethod; reason?: string }> {
  const wanted: "on" | "off" = on ? "on" : "off";

  const useFallback = async (why: string): Promise<{ ok: boolean; method: MuteMethod }> => {
    log(`grok mute wanted=${wanted} fallback reason=${why}`);
    try {
      return await fallback();
    } catch {
      return { ok: false, method: "fallback" };
    }
  };

  // fix32 I2: ask the host to toggle only if the mute button differs from the wanted state. The host reads the
  // button's own ToggleState, so the full pre-snapshot (1-2 s) is skipped. Older hosts ignore `target` and just toggle,
  // so fall back to the snapshot path when the reply does not carry muteBefore.
  try {
    const direct = await uiaHost.request({ cmd: "click-mute-toggle", target: wanted });
    const df = fieldsOf(direct);
    const before = str(df, "muteBefore");
    if (direct.ok === true && (before === "on" || before === "off")) {
      const method = str(df, "method") === "click" ? "click" : "invoke";
      log(`grok mute wanted=${wanted} direct before=${before} pressed=${df.pressed === false ? "false" : "true"} method=${method}`);
      return { ok: true, method };
    }
    if (direct.ok !== true && (direct.error === "mute-absent" || str(df, "error") === "mute-absent")) {
      log(`grok mute wanted=${wanted} skipped no-call`);
      return { ok: false, method: "invoke", reason: "no-call" };
    }
    if (direct.ok !== true && (direct.error === "toggle-failed" || direct.error === "toggle-unsupported")) {
      return useFallback(direct.error);
    }
    log(`grok mute wanted=${wanted} direct unavailable; snapshot path`);
  } catch (error) {
    log(`grok mute wanted=${wanted} direct failed ${error instanceof Error ? error.message : "error"}; snapshot path`);
  }

  let snapshot: RawHostResponse;
  try {
    snapshot = await uiaHost.request({ cmd: "snapshot" });
  } catch (error) {
    return useFallback(error instanceof Error ? error.message : "snapshot-failed");
  }
  if (snapshot.ok !== true) return useFallback(snapshot.error ?? "snapshot-failed");

  const fields = fieldsOf(snapshot);
  if (!optBool(fields, "hangup") && !str(fields, "hangupName")) {
    log(`grok mute wanted=${wanted} skipped no-call`);
    return { ok: false, method: "invoke", reason: "no-call" };
  }
  const current = muteOf(fields);
  if (current === "unknown") return useFallback("mute-unknown");

  const plan = muteTogglePlan(current, wanted);
  if (!plan.needsToggle) {
    log(`grok mute wanted=${wanted} skipped ${plan.reason}`);
    return { ok: true, method: "invoke" };
  }

  let click: RawHostResponse;
  try {
    click = await uiaHost.request({ cmd: "click-mute-toggle" });
  } catch (error) {
    return useFallback(error instanceof Error ? error.message : "click-failed");
  }
  if (click.ok !== true) return useFallback(click.error ?? "click-failed");

  const method = fieldsOf(click).method;
  const used: MuteMethod = method === "click" ? "click" : "invoke";
  log(`grok mute wanted=${wanted} ${plan.reason} method=${used}`);
  return { ok: true, method: used };
}
