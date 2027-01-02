import { describe, expect, it } from "vitest";
import { dozeHoldReason } from "../src/secretary/doze";

const idle = { phase: "idle", deskStatus: "idle", callMaybeLive: false, levelActive: false, micBacked: false };

describe("fix39 dozeHoldReason", () => {
  it("returns null when nothing holds the doze clock", () => {
    expect(dozeHoldReason(idle)).toBeNull();
  });
  it("holds with callLive when a call may be live but the desk reads idle", () => {
    expect(dozeHoldReason({ ...idle, callMaybeLive: true })).toBe("callLive");
  });
  it("holds with callLive when the desk status is not idle", () => {
    expect(dozeHoldReason({ ...idle, deskStatus: "live" })).toBe("callLive");
  });
  it("keeps the phase reason for a job phase", () => {
    expect(dozeHoldReason({ ...idle, phase: "transferring", callMaybeLive: true })).toBe("phase");
  });
  it("prefers callLive over level and micLive", () => {
    expect(dozeHoldReason({ ...idle, callMaybeLive: true, levelActive: true, micBacked: true })).toBe("callLive");
  });
  it("still reports level and micLive when no call may be live", () => {
    expect(dozeHoldReason({ ...idle, levelActive: true })).toBe("level");
    expect(dozeHoldReason({ ...idle, micBacked: true })).toBe("micLive");
  });
});
