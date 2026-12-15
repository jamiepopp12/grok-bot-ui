import { poppAddress } from "../bots/handoff";
import { localIntent, type Intent } from "../secretary/intent";
import type { SecretaryPhase } from "../secretary/machine";
import { parseOfficeIntent } from "./intent";
import type { OfficeCommand } from "./types";

export type DeskHearing =
  | { kind: "office"; command: OfficeCommand }
  | { kind: "secretary"; intent: Intent; endDictate: boolean }
  | { kind: "wake" }
  | { kind: "none" };

/**
 * Office commands sit beside the call secretary. A transfer or hang-up still wins.
 * "talk to Marge" stays a transfer. "open Bambu Studio" is an allowlisted launch.
 */
export function hearDeskLine(
  transcript: string,
  phase: SecretaryPhase,
  options?: { dictating?: boolean; now?: Date },
): DeskHearing {
  const now = options?.now ?? new Date();
  const local = localIntent(transcript);
  const secretary = local.type === "transfer" || local.type === "hangup";
  if (options?.dictating && (phase === "idle" || phase === "calling")) {
    if (secretary) return { kind: "secretary", intent: local, endDictate: true };
    const office = parseOfficeIntent(transcript, now);
    if (office && office.type !== "dictate-start") return { kind: "office", command: office };
    const text = transcript.replace(/\s+/g, " ").trim();
    if (text) return { kind: "office", command: { type: "dictate-line", text } };
    return { kind: "none" };
  }
  if (secretary && phase === "calling") return { kind: "secretary", intent: local, endDictate: false };
  if ((phase === "idle" || phase === "calling") && !secretary) {
    const office = parseOfficeIntent(transcript, now);
    if (office) return { kind: "office", command: office };
  }
  if (phase === "idle" && poppAddress(transcript).matched) return { kind: "wake" };
  if (secretary) return { kind: "secretary", intent: local, endDictate: false };
  return { kind: "none" };
}
