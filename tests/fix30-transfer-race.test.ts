import { describe, expect, it } from "vitest";
import { endFailedIsAlreadyOnTarget, liveChatMatchesTarget } from "../src/secretary/live-target";
import { bestSidebarButton, sidebarQueries, sidebarScore } from "../src/secretary/sidebar";

// Stand-in for the real liveBotFromLabels (signature not verified, see notes.md).
const fakeLiveBot = (labels: string[]): string | null => {
  const joined = labels.join(" ").toLowerCase();
  if (joined.includes("poppbot")) return "popp-bot";
  if (joined.includes("comic book guy")) return "comic-book-guy";
  return null;
};

describe("Item 10: call-still-live with live chat already on target", () => {
  it("matching live title is treated as success (no error notice)", () => {
    const matches = liveChatMatchesTarget(["PoppBot, Main Bot"], "popp-bot", fakeLiveBot);
    expect(matches).toBe(true);
    expect(endFailedIsAlreadyOnTarget("call-still-live", matches)).toBe(true);
  });

  it("call-still-live for a different bot still fails", () => {
    const matches = liveChatMatchesTarget(["Comic Book Guy - Technology"], "popp-bot", fakeLiveBot);
    expect(matches).toBe(false);
    expect(endFailedIsAlreadyOnTarget("call-still-live", matches)).toBe(false);
  });

  it("no titles or other failure reasons never count as on-target", () => {
    expect(liveChatMatchesTarget([], "popp-bot", fakeLiveBot)).toBe(false);
    expect(endFailedIsAlreadyOnTarget("no-hangup", true)).toBe(false);
    expect(endFailedIsAlreadyOnTarget(undefined, true)).toBe(false);
  });
});

describe("Item 11: popp-bot sidebar matching", () => {
  const bot = { id: "popp-bot", name: "Popp Bot" };
  const label = "PoppBot, Main Bot";

  it("sidebarQueries includes spaceless PoppBot", () => {
    const q = sidebarQueries(bot);
    expect(q).toContain("PoppBot");
    expect(q).toContain("Popp Bot");
  });

  it("PoppBot, Main Bot scores high for PoppBot", () => {
    expect(sidebarScore(label, "PoppBot")).toBeGreaterThanOrEqual(800);
  });

  it("best query score for the bot is high and picks the right button", () => {
    const best = bestSidebarButton(["Comic Book Guy - Technology", label], sidebarQueries(bot));
    expect(best?.name).toBe(label);
    expect(best!.score).toBeGreaterThanOrEqual(800);
  });

  it("does not match a longer name sharing the prefix", () => {
    expect(sidebarScore("PoppBotX", "PoppBot")).toBe(0);
  });
});
