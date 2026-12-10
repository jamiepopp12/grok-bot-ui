import { describe, expect, it, vi } from "vitest";
import { externalHttpsUrl, onExternalLinkClick, XAI_CONSOLE_URL } from "../src/core/external-link";

describe("external https links", () => {
  it("opens the xAI console in the system browser and refuses anything else", () => {
    const openExternal = vi.fn();
    const event = { preventDefault: vi.fn() };
    expect(onExternalLinkClick(event, XAI_CONSOLE_URL, openExternal)).toBe(true);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(openExternal).toHaveBeenCalledWith("https://console.x.ai/team/default/api-keys");

    openExternal.mockClear();
    for (const blocked of [
      "http://console.x.ai/team/default/api-keys",
      "javascript:alert(1)",
      "file:///C:/Windows/system32",
      "grokbot://app",
      "https://user:pass@console.x.ai/keys",
      "not a url",
    ]) {
      expect(onExternalLinkClick({ preventDefault() {} }, blocked, openExternal)).toBe(false);
      expect(externalHttpsUrl(blocked)).toBeNull();
    }
    expect(openExternal).not.toHaveBeenCalled();
  });
});
