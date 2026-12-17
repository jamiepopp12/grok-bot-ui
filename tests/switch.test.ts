import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { planCallChange, planPick } from "../src/bots/calls";
import { botForTranscript } from "../src/bots/map";
import { DEFAULT_HANGUP_PHRASES, DEFAULT_TRANSFER_PHRASES } from "../src/bots/phrases";
import { focusTarget, overlayEffect } from "../src/core/window-policy";

const homerUrl = "grokbot://app/v1/agent?id=1e382b82-463c-467a-b2e0-54dbab110077";
describe("mid-call transfer", () => {
  it("stays passive on a call, and a button pick can still switch", () => {
    expect(planCallChange("supreme-leader", "Homer", "normal").kind).toBe("none");
    expect(planCallChange("supreme-leader", "switch to Homer", "normal").kind).toBe("none");
    const phrased = planCallChange(null, "switch to Homer", "normal");
    const picked = planPick("supreme-leader", botForTranscript("Homer", { wakeSensitivity: "normal" })!);
    expect(phrased.hangup).toBe(false);
    expect(picked.hangup).toBe(true);
    for (const plan of [phrased, picked]) {
      expect(plan.kind).toBe("switch");
      expect(plan.pressCall).toBe(true);
      expect(plan.url).toBe(homerUrl);
      expect(plan.botId).toBe("homer");
      expect(plan.botName).toBe("Homer");
      expect(plan.pill).toBe("On call with Homer");
      expect(plan.minimizeOverlay).toBe(false);
      expect(plan.hideOverlay).toBe(false);
      expect(plan.moveOrResize).toBe(false);
    }
  });

  it("accepts a transfer at the start of the line and ignores one during a call", () => {
    expect(planCallChange(null, "transfer to Comic Book Guy").botId).toBe("comic-book-guy");
    expect(planCallChange("supreme-leader", "transfer to Comic Book Guy").kind).toBe("none");
    expect(planCallChange(null, "please transfer to Comic Book Guy now").kind).toBe("none");
    expect(planCallChange("supreme-leader", "can you get me Ned").kind).toBe("none");
    expect(planCallChange(null, "get me Ned").botId).toBe("ned");
    expect(planCallChange(null, "put me through to Flanders").botId).toBe("ned");
    expect(planCallChange(null, "Homer").hangup).toBe(false);
    expect(planCallChange("supreme-leader", "I like Homer").kind).toBe("none");
    expect(planCallChange("supreme-leader", "hey homer what is the type").kind).toBe("none");
  });

  it("hangs up only on a whole hang-up line", () => {
    expect(planCallChange("homer", "end call").kind).toBe("return-to-popp");
    expect(planCallChange("homer", "hang up").kind).toBe("return-to-popp");
    expect(planCallChange("homer", "end the call").kind).toBe("return-to-popp");
    expect(planCallChange("homer", "bye").kind).toBe("return-to-popp");
    expect(planCallChange("homer", "goodbye").kind).toBe("return-to-popp");
    expect(planCallChange("homer", "that's all").kind).toBe("return-to-popp");
    expect(planCallChange("homer", "end call").pill).toBe("With Popp Bot");
    expect(planCallChange(null, "goodbye").kind).toBe("none");
    expect(planCallChange("homer", "bye for now Homer").kind).toBe("none");
    expect(planCallChange("homer", "say goodbye to grandma").kind).toBe("none");
    expect(planCallChange("homer", "can you stop that").kind).toBe("none");
    expect(planCallChange("homer", "end").kind).toBe("none");
    expect(planCallChange("homer", "stop").kind).toBe("none");
    expect(planCallChange("homer", "end call").pressCall).toBe(false);
    expect(planCallChange("homer", "end call").hangup).toBe(true);
  });

  it("does not treat common words as short names", () => {
    const settings = { wakeSensitivity: "normal" as const };
    for (const word of ["more", "car", "able", "auto", "call", "all"]) {
      expect(botForTranscript(word, settings)).toBeNull();
    }
    expect(botForTranscript("Moe", settings)?.id).toBe("moe");
    expect(botForTranscript("Abe", settings)?.id).toBe("abe");
    expect(botForTranscript("Carl", settings)?.id).toBe("carl");
    expect(botForTranscript("Otto", settings)?.id).toBe("otto");
  });

  it("keeps new short names exact and leaves plain Popp unmatched", () => {
    const settings = { wakeSensitivity: "normal" as const };
    expect(botForTranscript("Popp", settings)).toBeNull();
    expect(botForTranscript("Popp Consulting", settings)?.id).toBe("popp-consulting");
    expect(botForTranscript("Popp Industries", settings)?.id).toBe("popp-industries");
    expect(botForTranscript("Custom Creations", settings)?.id).toBe("popp-custom");
    expect(botForTranscript("Custom", settings)).toBeNull();
    expect(botForTranscript("Industries", settings)?.id).toBe("popp-industries");
    expect(botForTranscript("Day", settings)).toBeNull();
    expect(botForTranscript("Jesus", settings)).toBeNull();
    expect(botForTranscript("Cad", settings)).toBeNull();
    expect(botForTranscript("BJ", settings)?.id).toBe("bj");
    expect(botForTranscript("be", settings)).toBeNull();
    expect(botForTranscript("Bob", settings)?.id).toBe("sideshow-bob");
    expect(botForTranscript("job", settings)).toBeNull();
    expect(botForTranscript("Kent", settings)?.id).toBe("kent");
    expect(botForTranscript("Grim", settings)?.id).toBe("grim-reaper");
    expect(botForTranscript("Edna", settings)?.id).toBe("edna");
    expect(botForTranscript("Hoover", settings)?.id).toBe("elizabeth");
    expect(planCallChange("supreme-leader", "transfer to Popp").kind).toBe("none");
    expect(planCallChange(null, "transfer to Popp Consulting").botId).toBe("popp-consulting");
  });

  it("keeps the published phrase lists", () => {
    expect(DEFAULT_TRANSFER_PHRASES).toEqual([
      "transfer me back to",
      "transfer back to",
      "transfer me to",
      "transfer to",
      "transfer",
      "connect me to",
      "connect me with",
      "connect to",
      "connect",
      "switch to",
      "send me to",
      "talk to",
      "call",
      "go to",
      "get me",
      "put me through to",
    ]);
    expect(DEFAULT_HANGUP_PHRASES).toEqual(
      expect.arrayContaining(["end call", "hang up", "end the call", "bye", "goodbye", "that's all", "bye bye", "see ya", "peace out", "gotta go"]),
    );
  });
});

describe("split screen stays put", () => {
  it("does not minimize or move the overlay for a call gesture", () => {
    for (const gesture of ["switch", "start", "hangup", "timeout"] as const) {
      const effect = overlayEffect(gesture);
      expect(effect.minimize).toBe(false);
      expect(effect.hide).toBe(false);
      expect(effect.move).toBe(false);
      expect(effect.resize).toBe(false);
      expect(effect.focusOverlay).toBe(false);
      expect(effect.alwaysOnTop).toBe(false);
    }
    expect(overlayEffect("manual-minimize").minimize).toBe(true);
    expect(focusTarget(true)).toBe("self");
    expect(focusTarget(false)).toBe("self");
  });

  it("the call path in main no longer minimizes or restores the overlay", () => {
    const main = readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8");
    const uia = main.slice(main.indexOf("async function runUia"), main.indexOf("function lastJson"));
    const summon = main.slice(main.indexOf('ipcMain.handle("grok:summon"'), main.indexOf('ipcMain.handle("grok:hangup"'));
    expect(uia).not.toContain("minimize(");
    expect(uia).not.toContain("setBounds");
    expect(uia).not.toContain("restoreOverlay");
    expect(summon).not.toContain("minimize(");
    expect(summon).not.toContain("restoreOverlay");
    expect(summon).not.toContain("setBounds");
    const desk = readFileSync(new URL("../src/renderer/useDesk.ts", import.meta.url), "utf8");
    expect(desk).toContain("restoreWindow");
    expect(desk).toContain("desk focus self after call");
  });
});
