import type { OfficeLauncher } from "../core/types";

const SHELLS = new Set([
  "cmd",
  "cmd.exe",
  "powershell",
  "powershell.exe",
  "pwsh",
  "pwsh.exe",
  "bash",
  "bash.exe",
  "sh",
  "sh.exe",
  "wscript",
  "wscript.exe",
  "cscript",
  "cscript.exe",
  "reg",
  "reg.exe",
  "regedit",
  "regedit.exe",
  "msiexec",
  "msiexec.exe",
]);

export function suggestedLaunchers(): OfficeLauncher[] {
  return [
    { id: "bambu-studio", label: "Bambu Studio", kind: "app", target: "" },
    { id: "quotes", label: "Quotes", kind: "folder", target: "" },
  ];
}

export function quoteFolderCandidates(home: string): string[] {
  const root = home.replace(/[\\/]+$/, "");
  const sep = root.includes("\\") ? "\\" : "/";
  return ["OneDrive\\Quotes", "OneDrive\\Quote", "Documents\\Quotes", "Documents\\Quote"].map((tail) => `${root}${sep}${tail.replace(/\\/g, sep)}`);
}

export function launchersFromShortcuts(files: { name: string; fullPath: string }[]): OfficeLauncher[] {
  const found: OfficeLauncher[] = [];
  for (const file of files) {
    if (/bambu studio/i.test(file.name)) found.push({ id: "bambu-studio", label: "Bambu Studio", kind: "app", target: file.fullPath });
  }
  return found;
}

export function effectiveLaunchers(saved: OfficeLauncher[], discovered: OfficeLauncher[]): OfficeLauncher[] {
  if (saved.length) return saved.map((item) => ({ ...item }));
  const byId = new Map<string, OfficeLauncher>();
  for (const item of suggestedLaunchers()) byId.set(item.id, { ...item });
  for (const item of discovered) byId.set(item.id, { ...item });
  return [...byId.values()];
}

function compact(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function matchLauncher(query: string, list: OfficeLauncher[]): OfficeLauncher | null {
  const want = compact(query);
  if (want.length < 3) return null;
  let best: OfficeLauncher | null = null;
  let score = 0;
  for (const item of list) {
    const label = compact(item.label);
    if (!label) continue;
    if (label === want) return item;
    if (want.includes(label) || label.includes(want)) {
      const next = Math.min(label.length, want.length);
      if (next > score) {
        best = item;
        score = next;
      }
    }
  }
  return score >= 4 ? best : null;
}

export function isFullPath(target: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(target) || target.startsWith("\\\\") || target.startsWith("/");
}

export function launchAllowed(launcher: OfficeLauncher, allow: OfficeLauncher[]): { ok: true } | { ok: false; reason: string } {
  const listed = allow.some((item) => item.id === launcher.id && item.target === launcher.target && item.kind === launcher.kind);
  if (!listed) return { ok: false, reason: "That target is not on the allowlist." };
  const target = launcher.target.trim();
  if (!target) return { ok: false, reason: "No path saved." };
  if (!isFullPath(target)) return { ok: false, reason: "The path has to be a full path." };
  if (/[\0\r\n;&|`]/.test(target)) return { ok: false, reason: "That path is not allowed." };
  const base = target.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (SHELLS.has(base)) return { ok: false, reason: "Popp Bot will not run a shell." };
  if (launcher.kind === "app" && !/\.(exe|lnk)$/i.test(target)) return { ok: false, reason: "Apps on the list have to be an .exe or a Start menu shortcut." };
  return { ok: true };
}

export function planLaunch(query: string, list: OfficeLauncher[]): { ok: true; launcher: OfficeLauncher } | { ok: false; speech: string } {
  const match = matchLauncher(query, list);
  if (!match) return { ok: false, speech: `I don't have “${query}” on the allowlist. Add it in Accounts.` };
  if (!match.target.trim()) return { ok: false, speech: `${match.label} is on the list, but the path is empty. Add it in Accounts.` };
  const allowed = launchAllowed(match, list);
  if (!allowed.ok) return { ok: false, speech: allowed.reason };
  return { ok: true, launcher: match };
}
