import type { GrokUiState } from "./call-signals";
import { liveBotFromLabels } from "./avatar";

export const NATIVE_TRANSFER_GRACE_MS = 4000;

const POLL_MS = 200;

function namedBot(snap: GrokUiState): string | null {
  return liveBotFromLabels(snap.titles ?? [], snap.labels ?? []);
}

export function nativeTargetLive(
  snap: GrokUiState,
  targetBotId: string,
  observedTarget = false,
): boolean {
  if (!snap.treeReady || snap.endChatModal) return false;
  if (!(snap.hangup || snap.returnToCall)) return false;
  const named = namedBot(snap);
  if (named !== null && named !== targetBotId) return false;
  return named === targetBotId || observedTarget;
}

export async function waitForNativeTransfer(o: {
  targetBotId: string;
  snapshot: () => Promise<GrokUiState>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  log: (line: string) => void;
  check: () => void; // throws if cancelled
  observedLiveBot?: () => string | null;
}): Promise<GrokUiState | null> {
  const { targetBotId } = o;
  const start = o.now();
  const initialObserved = o.observedLiveBot ? o.observedLiveBot() : null;

  for (;;) {
    o.check();
    let snap: GrokUiState | null = null;
    try {
      snap = await o.snapshot();
    } catch {
      snap = null; // unknown; retry after sleeping
    }
    o.check();

    const elapsed = o.now() - start;

    if (snap) {
      const current = o.observedLiveBot ? o.observedLiveBot() : null;
      const observedChanged =
        current !== initialObserved && current === targetBotId;
      const detected = nativeTargetLive(snap, targetBotId, observedChanged);
      if (detected) {
        o.log(`transfer native followed ${targetBotId} ms=${elapsed}`);
        return snap;
      }
    }

    if (elapsed >= NATIVE_TRANSFER_GRACE_MS) {
      o.log("transfer native timeout, ui fallback");
      return null;
    }

    await o.sleep(Math.min(POLL_MS, NATIVE_TRANSFER_GRACE_MS - elapsed));
  }
}

/** Sources of explicit spoken transfers that may need to wait for a native (in-app) transfer. */
const NATIVE_WAIT_SOURCES: readonly string[] = ["debouncer", "explicit", "model"];

/**
 * Decide once, at job start, whether a transfer should wait for a native transfer first.
 * Only explicit spoken transfers (debouncer / explicit / model) opt in, and only when a call is live
 * (status not idle, held live, or any live-call sign). Idle transfers, wake calls and buttons stay immediate.
 */
export function shouldWaitForNativeTransfer(args: {
  kind: "wake" | "transfer";
  source: string;
  statusIdle: boolean;
  heldLive: boolean;
  liveSigns: boolean;
}): boolean {
  if (args.kind !== "transfer") return false;
  if (!NATIVE_WAIT_SOURCES.includes(args.source)) return false;
  return !args.statusIdle || args.heldLive || args.liveSigns;
}
