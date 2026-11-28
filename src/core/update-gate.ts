/** How often the installed app asks GitHub if a newer build exists. */
export const UPDATE_CHECK_MS = 2 * 60 * 60 * 1000;

export interface UpdateGate {
  callActive: boolean;
  /** Overlay is sitting quietly. A live call is never idle enough to install. */
  idle: boolean;
  quitting: boolean;
  downloaded: boolean;
}

/**
 * Silent install is allowed only when a package is already downloaded and
 * Jamie is not on a call. Quitting installs if the call is already down.
 * An idle desk installs without a click. A live call always waits.
 */
export function formatCheckedAt(iso: string): string {
  if (!iso) return "Not yet";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Not yet";
  return date.toLocaleString();
}

export function mayInstallUpdate(gate: UpdateGate): boolean {
  if (!gate.downloaded) return false;
  if (gate.callActive) return false;
  if (gate.quitting) return true;
  return gate.idle;
}
