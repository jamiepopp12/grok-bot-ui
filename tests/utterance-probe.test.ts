import { describe, expect, it } from "vitest";
import { createUtteranceDebouncer, type UtteranceCommit } from "../src/secretary/utterance";

const roster = [{ id: "homer", name: "Homer" }];

function setup() {
  const commits: UtteranceCommit[] = [];
  const misses: string[] = [];
  const debouncer = createUtteranceDebouncer({
    silenceMs: 1200,
    roster,
    onCommit: (commit) => commits.push(commit),
    onUnresolved: (message) => misses.push(message),
  });
  return { debouncer, commits, misses };
}

describe("probe partials (one discrete phrase per utterance id)", () => {
  it("a later phrase under the same id overwrites a held transfer (the 2.5.0 probe bug)", () => {
    const { debouncer, commits } = setup();
    debouncer.onPartial("u0", "transfer to Homer", 0);
    for (let n = 1; n <= 15; n += 1) debouncer.onPartial("u0", `still listening ${n}`, n * 200);
    debouncer.tick(5000);
    expect(commits).toHaveLength(0);
  });

  it("commits the transfer after 1.2 s of silence when each phrase has its own id", () => {
    const { debouncer, commits } = setup();
    debouncer.onPartial("p1", "transfer to Homer", 0);
    for (let n = 1; n <= 15; n += 1) debouncer.onPartial(`p${n + 1}`, `still listening ${n}`, n * 200);
    expect(debouncer.tick(1000)).toEqual([]);
    expect(debouncer.tick(1250)).toEqual(["p1"]);
    expect(commits.map((c) => c.botId)).toEqual(["homer"]);
    expect(debouncer.onFinal("p1", "transfer to Homer", 1700)).toBe("duplicate");
    expect(commits).toHaveLength(1);
  });

  it("closing an unknown-name phrase with a final reports the miss once", () => {
    const { debouncer, commits, misses } = setup();
    debouncer.onPartial("p1", "transfer me to Ziggy", 0);
    expect(debouncer.tick(1500)).toEqual([]);
    expect(debouncer.onFinal("p1", "transfer me to Ziggy", 1700)).toBe("fired");
    expect(misses).toHaveLength(1);
    expect(commits).toHaveLength(0);
  });
});
