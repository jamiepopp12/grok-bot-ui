import { describe, expect, it } from "vitest";
import { fallbackVideoSrc, isPlayInterrupted, planFailRecovery } from "../src/renderer/emotes/EmotePlayer";

describe("isPlayInterrupted", () => {
  it("detects an Error named AbortError", () => {
    const err = new Error("aborted");
    err.name = "AbortError";
    expect(isPlayInterrupted(err)).toBe(true);
  });

  it("detects the DOMException from an interrupted play()", () => {
    const err = new DOMException("The play() request was interrupted by a new load request.", "AbortError");
    expect(isPlayInterrupted(err)).toBe(true);
  });

  it("detects an 'interrupted' message even without the AbortError name", () => {
    expect(isPlayInterrupted(new Error("The play() request was interrupted by a call to pause()."))).toBe(true);
  });

  it("treats real failures and non-error values as not interrupted", () => {
    expect(isPlayInterrupted(new DOMException("play() failed because the user didn't interact", "NotAllowedError"))).toBe(false);
    expect(isPlayInterrupted(new Error("MEDIA_ERR_SRC_NOT_SUPPORTED"))).toBe(false);
    expect(isPlayInterrupted(undefined)).toBe(false);
    expect(isPlayInterrupted(null)).toBe(false);
    expect(isPlayInterrupted("interrupted")).toBe(false);
    expect(isPlayInterrupted({ name: 42, message: 7 })).toBe(false);
  });
});

describe("fallbackVideoSrc", () => {
  it("keeps video sources", () => {
    expect(fallbackVideoSrc("emotes/idle.mp4")).toBe("emotes/idle.mp4");
  });

  it("rejects missing and WebP sources", () => {
    expect(fallbackVideoSrc(undefined)).toBeNull();
    expect(fallbackVideoSrc(null)).toBeNull();
    expect(fallbackVideoSrc("")).toBeNull();
    expect(fallbackVideoSrc("emotes/idle.webp")).toBeNull();
  });
});

describe("planFailRecovery", () => {
  const base = { outgoingWorks: false, failedSrc: "emotes/wave.mp4", fallbackSrc: "emotes/idle.mp4", fallbackTried: false };

  it("keeps a working visible slot first", () => {
    expect(planFailRecovery({ ...base, outgoingWorks: true })).toBe("outgoing");
  });

  it("uses the idle fallback when nothing working is on screen", () => {
    expect(planFailRecovery(base)).toBe("fallback");
    expect(planFailRecovery({ ...base, failedSrc: null })).toBe("fallback");
  });

  it("never retries the fallback for itself or twice (no loops)", () => {
    expect(planFailRecovery({ ...base, failedSrc: "emotes/idle.mp4" })).toBe("poster");
    expect(planFailRecovery({ ...base, fallbackTried: true })).toBe("poster");
  });

  it("falls back to the poster when there is no fallback clip", () => {
    expect(planFailRecovery({ ...base, fallbackSrc: undefined })).toBe("poster");
    expect(planFailRecovery({ ...base, fallbackSrc: null })).toBe("poster");
    expect(planFailRecovery({ ...base, fallbackSrc: "" })).toBe("poster");
  });
});
