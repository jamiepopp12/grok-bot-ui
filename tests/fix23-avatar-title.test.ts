// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { liveBotFromLabels } from "../src/secretary/avatar";

// Regression: during a live (muted) call the stand-in renames its window to "Homer" and the avatar
// must follow the live title ("avatar homer" in the desk log). The follow happens in ingest() in
// useSecretary.ts from background polls, and the titles come from the UIA host snapshot.

function readSource(relative: string): string {
  return readFileSync(new URL(relative, import.meta.url), "utf8").replace(/\r\n/g, "\n");
}

/** Text of a PowerShell function: from "function Name" up to the next "function " line. */
function psFunction(src: string, name: string): string {
  const escaped = name.replace(/-/g, "\\-");
  const start = src.search(new RegExp(`^function ${escaped}\\b`, "m"));
  expect(start, `function ${name} not found in uia-host.ps1`).toBeGreaterThanOrEqual(0);
  const rest = src.slice(start + 1);
  const next = rest.search(/\nfunction /);
  return next === -1 ? src.slice(start) : src.slice(start, start + 1 + next);
}

describe("fix23 avatar title: windows/uia-host.ps1 Get-Snapshot", () => {
  const ps = readSource("../windows/uia-host.ps1");
  const body = psFunction(ps, "Get-Snapshot");

  it("reads the window title live through Win32 GetWindowText", () => {
    expect(body).toContain("GetWindowText");
  });

  it("builds the titles list from that $title", () => {
    expect(body).toContain("titles += $title");
  });

  it("does not read the title only from a cached property", () => {
    expect(body).not.toContain("$window.Cached.Name");
  });
});

describe("fix23 avatar title: useSecretary background poll", () => {
  const src = readSource("../src/renderer/useSecretary.ts");
  const start = src.indexOf("const pollTimer = setInterval(");
  const end = start >= 0 ? src.indexOf("}, POLL_MS)", start) : -1;

  it("finds the pollTimer callback", () => {
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
  });

  it("does not skip background polls based on pendingRef", () => {
    const body = src.slice(start, end);
    expect(body).not.toMatch(/pendingRef\.current\s*>\s*0\s*\)\s*return/);
  });

  it("limits any skip to wake/transfer jobs", () => {
    const body = src.slice(start, end);
    const pollingAt = body.indexOf("polling = true");
    expect(pollingAt).toBeGreaterThanOrEqual(0);
    const beforePolling = body.slice(0, pollingAt);
    if (beforePolling.includes("return;")) {
      expect(body).toMatch(/kind === "wake" \|\| .*kind === "transfer"/);
    }
  });
});

describe("fix23 avatar title: avatar rule", () => {
  const src = readSource("../src/renderer/useSecretary.ts");

  it("ingest gates the live-title avatar update on a live call and no job", () => {
    expect(src).toContain('next !== "idle" && !jobRef.current');
    expect(src).toContain("liveBotFromLabels(poll.titles");
  });

  it("deriveCallStatus returns idle without a tree or without hangup/modal, and live/muted behind an open End chat modal (fix36)", () => {
    const signals = readSource("../src/secretary/call-signals.ts");
    // fix36: idle when !treeReady, or when neither Hang up nor the End chat modal is present.
    expect(signals).toContain('if (!s.treeReady) return "idle"');
    expect(signals).toContain('if (!s.hangup) return "idle"');
    // fix36: the End chat modal hides Hang up but the call is still live (or muted) behind it.
    expect(signals).toContain("s.endChatModal === true");
    // The modal check must come before the hangup check, otherwise the modal would read as idle.
    expect(signals.indexOf("s.endChatModal === true")).toBeLessThan(signals.indexOf('if (!s.hangup) return "idle"'));
  });
});

describe("fix23 avatar title: liveBotFromLabels", () => {
  it('maps a live title "Homer" to homer', () => {
    expect(liveBotFromLabels(["Homer"], [])).toBe("homer");
  });

  it('does not pick a bot from the generic "Grok Bot" title', () => {
    expect(liveBotFromLabels(["Grok Bot"], [])).toBeNull();
  });
});
