import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createRecognizerLog, recognizerShouldRun } from "../src/renderer/audio/recognizer-state";

type Status = "idle" | "live" | "muted";

describe("fix27 recognizerShouldRun", () => {
  it("is true at every step of idle -> live -> muted -> transfer -> live", () => {
    const steps: Array<{ status: Status; localMuted: boolean; jobRunning: boolean; sleeping: boolean }> = [
      { status: "idle", localMuted: false, jobRunning: false, sleeping: false },
      { status: "idle", localMuted: false, jobRunning: false, sleeping: true },
      { status: "live", localMuted: false, jobRunning: false, sleeping: false },
      { status: "muted", localMuted: false, jobRunning: false, sleeping: false },
      { status: "muted", localMuted: true, jobRunning: false, sleeping: false },
      { status: "live", localMuted: false, jobRunning: true, sleeping: false },
      { status: "live", localMuted: false, jobRunning: false, sleeping: false },
    ];
    for (const step of steps) expect(recognizerShouldRun(step)).toBe(true);
  });
});

describe("fix27 createRecognizerLog", () => {
  it("formats the line and logs only on change", () => {
    const log = createRecognizerLog();
    expect(log.change("started", "mount")).toBe("recognizer started reason=mount");
    expect(log.change("started", "mount")).toBeNull();
    expect(log.change("failed", "NotAllowedError: denied")).toBe("recognizer failed reason=NotAllowedError: denied");
    expect(log.change("failed", "NotAllowedError: denied")).toBeNull();
    // Same state, new reason counts as a change.
    expect(log.change("failed", "other")).toBe("recognizer failed reason=other");
    expect(log.change("stopped", "unmount")).toBe("recognizer stopped reason=unmount");
    expect(log.change("stopped", "unmount")).toBeNull();
    // Same reason, new state counts as a change.
    expect(log.change("started", "unmount")).toBe("recognizer started reason=unmount");
  });
});

describe("fix27 useSecretary source", () => {
  const src = readFileSync(fileURLToPath(new URL("../src/renderer/useSecretary.ts", import.meta.url)), "utf8");

  it("calls loop.stop() exactly once, inside the effect cleanup", () => {
    const stops = src.match(/loop\.stop\(\)/g) ?? [];
    expect(stops.length).toBe(1);
    const cleanupStart = src.indexOf("stopped = true;");
    expect(cleanupStart).toBeGreaterThan(-1);
    expect(src.indexOf("stopped = true;", cleanupStart + 1)).toBe(-1);
    expect(src.indexOf("loop.stop()")).toBeGreaterThan(cleanupStart);
  });

  it("never pauses the recognizer", () => {
    expect(src).not.toContain("setPaused(true)");
    expect(src).not.toMatch(/setPaused\(\s*true\s*\)/);
  });

  it("logs the recognizer lifecycle", () => {
    expect(src).toContain("recognizer starting reason=mount");
    expect(src).toContain('recognizerLog.change("started", "mount")');
    expect(src).toContain('recognizerLog.change("failed"');
    expect(src).toContain('recognizerLog.change("stopped", "unmount")');
    expect(src).toContain("recognizer running state=");
  });
});
