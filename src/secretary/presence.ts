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
    label: "Idle" | "Sleeping" | "Live" | "Muted";
  };
  caption: string | null;
  avatarBotId: string;
  face: CallFace;
}

export function deriveDeskView(input: {
  status: GrokCallStatus;
  job: TransferJobView | null;
  confirmedBotId: string;
  dozing: boolean;
  grokTalking: boolean;
  micTalking: boolean;
  reaction: CallFace | null;
}): DeskView {
  const { status, job, dozing, reaction } = input;

  let badge: DeskView["badge"];
  if (status === "idle") {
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

  return { badge, caption, avatarBotId: input.confirmedBotId || "popp-bot", face };
}
