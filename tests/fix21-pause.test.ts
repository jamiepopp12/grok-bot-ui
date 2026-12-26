import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { RoomProps } from "../src/renderer/components/RoomProps";
import { LivingActor } from "../src/renderer/components/LivingActor";
import { isStageBusy } from "../src/renderer/stage-life";

function busy(s: any): boolean {
  return isStageBusy(s);
}

function renderProps(paused: boolean): string {
  return renderToStaticMarkup(
    createElement(RoomProps as any, {
      visible: true,
      actorX: 0.5,
      actorY: 0.75,
      sleeping: false,
      inCall: false,
      paused,
    }),
  );
}

function renderActor(lifeBusy: boolean): string {
  return renderToStaticMarkup(
    createElement(
      LivingActor as any,
      {
        active: true,
        sleeping: false,
        talking: false,
        listening: false,
        speechLevel: 0,
        clipKey: "idle",
        lifeBusy,
      },
      createElement("div"),
    ),
  );
}

describe("fix21 stage pause during wake / transfer / call", () => {
  it("is not busy at idle", () => {
    expect(busy({ phase: "idle" })).toBe(false);
  });

  it("is busy during wake", () => {
    expect(busy({ phase: "waking" })).toBe(true);
    expect(busy({ phase: "idle", waking: true })).toBe(true);
  });

  it("is busy during transfer", () => {
    expect(busy({ phase: "transferring" })).toBe(true);
  });

  it("is busy during call", () => {
    expect(busy({ phase: "calling" })).toBe(true);
    expect(busy({ inCall: true, phase: "idle" })).toBe(true);
  });

  const states: Array<[string, any]> = [
    ["wake", { phase: "waking" }],
    ["transfer", { phase: "transferring" }],
    ["call", { phase: "calling" }],
  ];

  for (const [name, state] of states) {
    it(`pauses props and actor during ${name}`, () => {
      expect(renderProps(busy(state))).toContain('data-props-paused="true"');
      expect(renderActor(busy(state))).toContain('data-stage-paused="true"');
    });
  }

  it("resumes props and actor back at idle", () => {
    expect(renderProps(busy({ phase: "idle" }))).toContain('data-props-paused="false"');
    expect(renderActor(busy({ phase: "idle" }))).toContain('data-stage-paused="false"');
  });

  it("SecretaryOverlay wires stageBusy into props and actor", () => {
    const src = readFileSync(
      new URL("../src/renderer/components/SecretaryOverlay.tsx", import.meta.url),
      "utf8",
    );
    expect(src).toContain("paused={stageBusy}");
    expect(src).toContain("lifeBusy={stageBusy");
  });
});
