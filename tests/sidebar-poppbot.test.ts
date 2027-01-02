import { describe, expect, it } from "vitest";
import { BOTS } from "../src/bots/map";
import { bestSidebarButton, sidebarQueries, sidebarScore } from "../src/secretary/sidebar";

/** Same lookup clickSidebarBot does in useSecretary.ts. */
function queriesFor(name: string): string[] {
  const bot = BOTS.find((b) => b.name === name || b.id === name);
  return bot ? sidebarQueries(bot) : [name];
}

describe("Popp Bot sidebar queries", () => {
  const popp = BOTS.find((b) => b.id === "popp-bot");

  it("finds the Popp bot by id and by display name", () => {
    expect(popp).toBeDefined();
    expect(popp?.name).toBe("Popp Bot");
    expect(queriesFor("Popp Bot")).toEqual(sidebarQueries(popp!));
    expect(queriesFor("popp-bot")).toEqual(sidebarQueries(popp!));
  });

  it("includes the no-space PoppBot spelling", () => {
    expect(queriesFor("Popp Bot")).toContain("PoppBot");
  });

  it.each(["PoppBot, Main Bot", "PoppBot, Working", "PoppBot, Unread activity", "PoppBot"])(
    "matches the real sidebar label %s",
    (label) => {
      const queries = queriesFor("Popp Bot");
      const best = bestSidebarButton([label], queries);
      expect(best).not.toBeNull();
      expect(best?.name).toBe(label);
      expect(Math.max(...queries.map((q) => sidebarScore(label, q)))).toBeGreaterThan(0);
    },
  );

  it("picks PoppBot, Main Bot out of a realistic sidebar", () => {
    const buttons = ["Mr. Smithers - Personal Assistant", "PoppBot, Main Bot", "Bambu Assistant, Working", "Popp Custom Creations"];
    expect(bestSidebarButton(buttons, queriesFor("Popp Bot"))?.name).toBe("PoppBot, Main Bot");
  });

  it('the old query ["Popp Bot"] alone does not match "PoppBot, Main Bot"', () => {
    expect(sidebarScore("PoppBot, Main Bot", "Popp Bot")).toBe(0);
    expect(bestSidebarButton(["PoppBot, Main Bot"], ["Popp Bot"])).toBeNull();
  });
});

describe("other roster bots keep matching", () => {
  it('Homer matches its stand-in label "Homer - Designer"', () => {
    const homer = BOTS.find((b) => b.id === "homer");
    expect(homer).toBeDefined();
    const best = bestSidebarButton(["Homer - Designer"], queriesFor(homer!.name));
    expect(best?.name).toBe("Homer - Designer");
  });
});
