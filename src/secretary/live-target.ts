/**
 * Item 10 helper: pure decision for "end-failed / call-still-live".
 * The resolver is injected so this module does not depend on where liveBotFromLabels lives.
 */
export function liveChatMatchesTarget(
  titles: readonly string[],
  targetBotId: string,
  liveBotFromLabels: (labels: string[]) => string | null | undefined,
): boolean {
  if (!titles.length) return false;
  return liveBotFromLabels([...titles]) === targetBotId;
}

/** True when a failed hangup only failed because the live call is already the target bot. */
export function endFailedIsAlreadyOnTarget(reason: string | undefined, liveMatchesTarget: boolean): boolean {
  return reason === "call-still-live" && liveMatchesTarget;
}
