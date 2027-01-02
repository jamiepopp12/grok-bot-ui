import { describe, expect, it } from "vitest";
import { defaultSettings } from "../src/core/settings";
import { invokeResult, parseUiaPayload, splitButtonNames } from "../src/core/uia";
import { hearDesk } from "../src/bots/calls";

describe("call buttons", () => {
  it("splits configured names and parses a helper result", () => {
    expect(splitButtonNames(" Call , Hang up ", "End")).toEqual(["Call", "Hang up"]);
    expect(splitButtonNames("  ", "Start voice chat, Call")).toEqual(["Start voice chat", "Call"]);
    const payload = parseUiaPayload('noise\n{"ok":true,"method":"invoke","via":"automationId","name":"Start voice chat"}\n');
    expect(payload?.method).toBe("invoke");
    expect(invokeResult('{"ok":true,"method":"click","via":"name","name":"Hang up"}')).toEqual({
      ok: true,
      method: "click",
      via: "name",
      name: "Hang up",
      error: undefined,
    });
    expect(invokeResult('{"ok":true,"method":"uia-invoke","via":"name","name":"Start voice chat"}').ok).toBe(true);
    expect(invokeResult('{"ok":true,"method":"uia-toggle","via":"name","name":"Mute"}')).toMatchObject({ ok: true, method: "invoke" });
    expect(invokeResult('{"ok":false,"method":"fallback","error":"not_found"}').ok).toBe(false);
    expect(defaultSettings().callButtonNames).toMatch(/Start voice chat/);
    expect(defaultSettings().learnedCall).toBeNull();
  });

  it("treats a first name as the wake word and keeps end standalone", () => {
    expect(hearDesk("Popp Bot", "loose").type).toBe("back");
    expect(hearDesk("supreme", "loose").type).toBe("none");
    expect(hearDesk("the supreme court is in session", "loose").type).toBe("none");
    expect(hearDesk("uh stop", "normal").type).toBe("none");
    expect(hearDesk("can you stop that", "normal").type).toBe("none");
    expect(hearDesk("end call", "normal").type).toBe("return-to-popp");
  });
});