import type { GrokCallStatus } from "./call-signals";
import type { CallFace } from "./call-emote";

export interface TransferJobView {
  kind: "wake" | "transfer" | "hangup" | "mute";
  targetBotId?: string;
  targetName?: string;
  step: string;
}

export interface DeskView {
  badge: {
    id: "idle" | "sleeping" | "live" | "muted";
    label: string;
  };
  caption: string | null;
  avatarBotId: string;
  face: CallFace;
}

/**
 * fix38: single source of truth for the red Hang-up button and the "Live" / "Muted" label.
 * Both come from the same live-call status, so they can never disagree:
 * idle -> no button and no Live label; live or muted -> button and label.
 */
export function deriveCallUiSync(status: GrokCallStatus): { showEndCall: boolean; showLiveLabel: boolean } {
  const live = status !== "idle";
  return { showEndCall: live, showLiveLabel: live };
}

export function deriveDeskView(input: {
  status: GrokCallStatus;
  job: TransferJobView | null;
  confirmedBotId: string;
  avatarName?: string;
  dozing: boolean;
  grokTalking: boolean;
  micTalking: boolean;
  reaction: CallFace | null;
  /** fix33: desk phase; "transferring"/"waking" count as in flight even if the job object is momentarily missing. */
  phase?: string;
  /**
   * fix37: the call is live but the bot on it is not known yet. The badge reads plain "Live" / "Muted"
   * (never "Live · <stale bot>") and the avatar is neutral (Popp Bot) until the bot is identified.
   */
  liveBotUnknown?: boolean;
}): DeskView {
  const { status, job, dozing, reaction, confirmedBotId, avatarName, phase } = input;
  // fix38: the Live/Muted label and the hang-up button share this one derivation.
  const sync = deriveCallUiSync(status);
  const unknownLive = input.liveBotUnknown === true && sync.showLiveLabel;
  const otherBot = Boolean(confirmedBotId) && confirmedBotId !== "popp-bot" && !unknownLive;

  // fix33: a transfer/wake in flight never reads Idle, even while the old call is down and the new one is not up yet.
  const inFlight = status === "idle" && (job?.kind === "transfer" || job?.kind === "wake" || phase === "transferring" || phase === "waking");
  const inFlightWake = job ? job.kind === "wake" : phase === "waking";

  let badge: DeskView["badge"];
  if (inFlight) {
    const verb = inFlightWake ? "Calling" : "Transferring";
    badge = { id: "live", label: job?.targetName ? `${verb} · ${job.targetName}` : `${verb}…` };
  } else if (otherBot && sync.showLiveLabel) {
    badge = status === "muted"
      ? { id: "muted", label: avatarName ? `Muted · ${avatarName}` : "Muted" }
      : { id: "live", label: avatarName ? `Live · ${avatarName}` : "Live" };
  } else if (!sync.showLiveLabel) {
    // fix38: no live call means never a lingering "Live".
    badge = dozing ? { id: "sleeping", label: "Sleeping" } : { id: "idle", label: "Idle" };
  } else if (status === "live") {
    badge = { id: "live", label: "Live" };
  } else {
    badge = { id: "muted", label: "Muted" };
  }

  let caption: string | null = null;
  if (job && job.targetName) {
    caption = job.kind === "transfer" ? `Transferring to ${job.targetName}…` : `Calling ${job.targetName}…`;
  }

  let face: CallFace;
  if (job) {
    face = "thinking";
  } else if (status === "idle") {
    face = dozing ? "sleep" : (reaction ?? (input.micTalking ? "listening" : "idle"));
  } else if (status === "live") {
    face = reaction ?? (input.grokTalking ? "talking" : "listening");
  } else {
    face = reaction ?? "idle";
  }

  const avatarBotId = unknownLive ? "popp-bot" : input.confirmedBotId || "popp-bot";
  return { badge, caption, avatarBotId, face };
}
