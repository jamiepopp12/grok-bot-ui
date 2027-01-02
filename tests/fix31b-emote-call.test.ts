import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { faceForCall } from "../src/secretary/call-emote";
import {
  REACTION_MIN_WATCHDOG_MS,
  emoteLogLine,
  reactionPlayerGone,
  reactionWatchdogMs,
  resolveDisplayFace,
} from "../src/secretary/reaction-guard";

type Phase = "idle" | "waking" | "calling" | "transferring" | "hanging-up";

interface Reaction {
  clips: string[];
  index: number;
}

interface Model {
  phase: Phase;
  reaction: Reaction | null;
  playerShown: boolean; // Popp video mounted (stageBotId === popp-bot)
  playerTarget: boolean; // Popp is the bot about to be shown (targetBotId === popp-bot)
  wakeWave: boolean;
  picked: string | null;
  asleep: boolean;
  logged: string; // faceMark
  log: string[];
}

function newModel(): Model {
  return { phase: "idle", reaction: null, playerShown: true, playerTarget: true, wakeWave: false, picked: null, asleep: false, logged: "", log: [] };
}

/** Mirrors SecretaryOverlay: the player-gone effect, then the face, then the emote log effect. */
function settle(m: Model, guard = true): void {
  if (guard && m.reaction && reactionPlayerGone({ playerShown: m.playerShown, playerTarget: m.playerTarget })) m.reaction = null;
  const callFace = faceForCall({ phase: m.phase, connecting: false, grokTalking: false, micTalking: false, line: "", dozing: false });
  const face = resolveDisplayFace({
    reactionFace: m.reaction?.clips[m.reaction.index] ?? null,
    wakeWave: m.wakeWave,
    picked: m.picked,
    asleep: m.asleep,
    callFace,
  });
  const line = emoteLogLine(m.logged, face);
  if (line) {
    m.logged = face;
    m.log.push(line);
  }
}

const CALL_FACE = /^emote (listening|talking|thinking)$/;

/** First call: a reaction whose player never reports "ended" is set before the call, then a transfer to Homer. */
function firstCallWithStuckReaction(guard: boolean): Model {
  const m = newModel();
  m.phase = "calling";
  m.reaction = { clips: ["get-up"], index: 0 }; // never ends
  settle(m, guard);
  m.phase = "transferring"; // job starts, target becomes Homer
  m.playerTarget = false;
  settle(m, guard);
  m.playerShown = false; // portrait swap decoded: Popp video unmounts
  settle(m, guard);
  return m;
}

describe("fix31b: emote follows the call", () => {
  it("documents the bug: a stuck reaction hides every call face (guard off)", () => {
    const m = firstCallWithStuckReaction(false);
    expect(m.log.filter((l) => CALL_FACE.test(l))).toEqual([]);
    expect(m.reaction).not.toBeNull();
  });

  it("with the guard the stuck reaction is dropped when the Popp video unmounts and thinking is logged", () => {
    const m = firstCallWithStuckReaction(true);
    expect(m.reaction).toBeNull();
    expect(m.log).toContain("emote thinking");
  });

  it("call -> hang-up -> second call logs the call face again", () => {
    const m = firstCallWithStuckReaction(true);

    // transfer to Homer done: call is live again
    m.phase = "calling";
    settle(m);
    expect(m.log[m.log.length - 1]).toBe("emote listening");

    // hang up, then idle
    m.phase = "hanging-up";
    settle(m);
    m.phase = "idle";
    settle(m);
    expect(m.log[m.log.length - 1]).toBe("emote idle");
    const secondCallStart = m.log.length;

    // second call: wake Popp Bot. Homer is still on screen, Popp is the target (hold).
    m.phase = "waking";
    m.playerTarget = true;
    m.playerShown = false;
    settle(m);

    // landing reaction starts while the swap to Popp is still pending: it must NOT be dropped
    m.phase = "calling";
    m.reaction = { clips: ["hero-landing"], index: 0 };
    settle(m);
    expect(m.reaction).not.toBeNull();
    expect(m.log[m.log.length - 1]).toBe("emote hero-landing");

    // swap done, Popp video plays the landing and reports ended
    m.playerShown = true;
    settle(m);
    expect(m.reaction).not.toBeNull();
    m.reaction = null;
    settle(m);

    const secondCall = m.log.slice(secondCallStart);
    expect(secondCall.filter((l) => CALL_FACE.test(l))).toContain("emote listening");
    expect(secondCall).toContain("emote thinking");
    expect(secondCall[secondCall.length - 1]).toBe("emote listening");
  });

  it("a reaction started while no Popp player exists or is coming (idle emote on a sticky bot) is dropped", () => {
    const m = newModel();
    m.phase = "idle";
    m.playerShown = false;
    m.playerTarget = false;
    m.reaction = { clips: ["idle-wave"], index: 0 };
    settle(m);
    expect(m.reaction).toBeNull();
  });

  it("a reaction with a mounted player is untouched", () => {
    const m = newModel();
    m.phase = "calling";
    m.reaction = { clips: ["hero-landing"], index: 0 };
    settle(m);
    expect(m.reaction).not.toBeNull();
    expect(m.log).toEqual(["emote hero-landing"]);
  });
});

describe("fix31b: helpers", () => {
  it("reactionPlayerGone only when the player is neither shown nor about to be shown", () => {
    expect(reactionPlayerGone({ playerShown: true, playerTarget: true })).toBe(false);
    expect(reactionPlayerGone({ playerShown: true, playerTarget: false })).toBe(false);
    expect(reactionPlayerGone({ playerShown: false, playerTarget: true })).toBe(false);
    expect(reactionPlayerGone({ playerShown: false, playerTarget: false })).toBe(true);
  });

  it("watchdog covers the remaining clips plus slack and never fires early", () => {
    expect(reactionWatchdogMs({ clips: ["a", "b"], index: 1 }, { a: 1000, b: 2500 })).toBe(5500);
    expect(reactionWatchdogMs({ clips: ["a", "b"], index: 0 }, { a: 1000, b: 2500 })).toBe(6500);
    expect(reactionWatchdogMs({ clips: ["a"], index: 0 }, { a: 500 })).toBe(REACTION_MIN_WATCHDOG_MS);
    expect(reactionWatchdogMs({ clips: ["x"], index: 0 }, {})).toBeGreaterThanOrEqual(6000);
  });

  it("resolveDisplayFace keeps the original priority", () => {
    const base = { reactionFace: null, wakeWave: false, picked: null, asleep: false, callFace: "listening" };
    expect(resolveDisplayFace(base)).toBe("listening");
    expect(resolveDisplayFace({ ...base, picked: "dance" })).toBe("dance");
    expect(resolveDisplayFace({ ...base, picked: "dance", asleep: true })).toBe("listening");
    expect(resolveDisplayFace({ ...base, picked: "dance", wakeWave: true })).toBe("wave");
    expect(resolveDisplayFace({ ...base, picked: "dance", wakeWave: true, reactionFace: "hero-landing" })).toBe("hero-landing");
  });

  it("emoteLogLine logs only on change", () => {
    expect(emoteLogLine("", "idle")).toBe("emote idle");
    expect(emoteLogLine("idle", "idle")).toBeNull();
    expect(emoteLogLine("idle", "listening")).toBe("emote listening");
  });
});

describe("fix31b: SecretaryOverlay wiring", () => {
  const src = readFileSync(fileURLToPath(new URL("../src/renderer/components/SecretaryOverlay.tsx", import.meta.url)), "utf8");

  it("uses the guard helpers", () => {
    expect(src).toContain('from "../../secretary/reaction-guard"');
    expect(src).toContain("reactionPlayerGone({ playerShown: showPoppVideo, playerTarget: targetBotId === POPP_BOT_ID })");
    expect(src).toContain("reactionWatchdogMs(reaction, durations)");
    expect(src).toContain("emoteLogLine(faceMark.current, face)");
    expect(src).toContain("resolveDisplayFace(");
  });

  it("no longer hard-wires the face expression", () => {
    expect(src).not.toMatch(/const face = reactionFace\s*\n\s*\? reactionFace/);
  });

  it("keeps the existing behavior it must not change", () => {
    expect(src).toContain("landingClip(");
    expect(src).toContain("if (!reaction || !isMuted) return;");
    expect(src).toContain("const showPoppVideo = stageBotId === POPP_BOT_ID;");
  });
});
