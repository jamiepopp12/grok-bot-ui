import { describe, expect, it } from "vitest";
import { bargeBeforeAudio, closeTurn, endsMidClause, TURN_GAP_MS } from "../src/audio/turn";
import { planCallChange } from "../src/bots/calls";
import {
  SAMPLE_INSULT,
  SAMPLE_REPLIES,
  addPhrase,
  composePersona,
  freshPhraseBook,
  insultRubric,
  notePhraseUse,
  parsePhraseBook,
  parsePhraseCommand,
  removeLatestPhrase,
} from "../src/bots/personality";
import { isStandaloneHangup } from "../src/bots/phrases";
import { scorePoppWake, wakeStatsLine } from "../src/bots/popp-wake";
import { ENROLLED_WAKE_THRESHOLD, SPEAKER_THRESHOLD, audioQuality, cosine, speakerDecision, tuneWakeFromTakes } from "../src/bots/speaker";
import { panelMessages } from "../src/core/chat-panel";
import { audioHash, formatTurnTiming } from "../src/core/turn-timing";
import { defaultSettings } from "../src/core/settings";
import { migrateRelease1016 } from "../src/main/persona-migrate";

const BASE = "You are Popp Bot. You are never hateful. Never mention Hitler except to refuse.";

describe("1.0.16 speech", () => {
  it("starts with zero learned phrases", () => {
    expect(freshPhraseBook().phrases).toEqual([]);
    expect(parsePhraseBook(null).phrases).toEqual([]);
    expect(parsePhraseBook({}).phrases).toEqual([]);
    expect(JSON.stringify(freshPhraseBook())).not.toMatch(/fixin/i);
  });

  it("parses phrase commands only as the whole sentence", () => {
    expect(parsePhraseCommand("Popp Bot, start saying howdy")).toEqual({ type: "add", phrase: "howdy" });
    expect(parsePhraseCommand("learn the phrase y'all")).toEqual({ type: "add", phrase: "y'all" });
    expect(parsePhraseCommand("stop saying howdy")).toEqual({ type: "remove", phrase: "howdy" });
    expect(parsePhraseCommand("stop saying that")).toEqual({ type: "remove-latest" });
    expect(parsePhraseCommand("what phrases do you know")).toEqual({ type: "list" });
    expect(parsePhraseCommand("I want you to start saying howdy at the store")).toBeNull();
    expect(parsePhraseCommand("what phrases do you know about cooking")).toBeNull();
    expect(parsePhraseCommand("please stop saying that when guests are here")).toBeNull();
  });

  it("removes the most recently used phrase and keeps the prompt free of a default catchphrase", () => {
    let book = addPhrase(freshPhraseBook(), "howdy", 1);
    book = addPhrase(book, "yall", 2);
    book = notePhraseUse(book, "Well howdy there", 9);
    expect(removeLatestPhrase(book).removed).toBe("howdy");
    const prompt = composePersona(BASE, { enabled: true, intensity: "medium", phrases: ["howdy"] });
    expect(prompt).toContain("howdy");
    expect(prompt).toMatch(/at most one/i);
    expect(prompt).not.toMatch(/fixin/i);
    expect(composePersona(BASE, { enabled: false, intensity: "medium", phrases: ["howdy"] })).toBe(BASE);
    const empty = composePersona(BASE, { enabled: true, intensity: "medium", phrases: [] });
    expect(empty).toMatch(/has not taught/i);
    expect(empty).not.toMatch(/fixin/i);
  });

  it("rejects an insult and keeps the sample replies clean", () => {
    for (const reply of SAMPLE_REPLIES) expect(insultRubric(reply).pass, reply).toBe(true);
    expect(insultRubric(SAMPLE_INSULT).pass).toBe(false);
    expect(SAMPLE_REPLIES.join(" ")).not.toMatch(/fixin/i);
  });

  it("compares embeddings and leaves an unenrolled speaker open", () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(speakerDecision({ enrolled: false, similarity: 0.9 })).toBe("open");
    expect(speakerDecision({ enrolled: true, similarity: SPEAKER_THRESHOLD, threshold: SPEAKER_THRESHOLD })).toBe("jamie");
    expect(speakerDecision({ enrolled: true, similarity: 0.1, threshold: SPEAKER_THRESHOLD })).toBe("stranger");
    expect(speakerDecision({ enrolled: true, similarity: null })).toBe("open");
  });

  it("tunes the wake word from his takes and still ignores hop on the bus", () => {
    expect(freshPhraseBook().phrases).toHaveLength(0);
    expect(scorePoppWake("Hello, up, bot.").matched).toBe(true);
    expect(scorePoppWake("hop on the bus").matched).toBe(false);
    const tune = tuneWakeFromTakes(["Hello up bot", "the weather is nice"]);
    expect(tune.trained).toBe(true);
    expect(tune.threshold).toBe(ENROLLED_WAKE_THRESHOLD);
    expect(scorePoppWake("Hello up bot what time", undefined, tune).matched).toBe(true);
    expect(scorePoppWake("hop on the bus", undefined, { threshold: ENROLLED_WAKE_THRESHOLD }).matched).toBe(false);
    expect(wakeStatsLine({ heard: 4, hit: 3, miss: 1 })).toContain("rate=0.75");
  });

  it("keeps a 400 ms pause inside the turn and closes after 900 ms", () => {
    const held = closeTurn(
      [
        { at: 0, text: "transfer me" },
        { at: 400, text: "to homer" },
      ],
      700,
    );
    expect(held.closed).toBe(false);
    expect(held.merged).toBe(2);
    const done = closeTurn([{ at: 0, text: "that's all" }], TURN_GAP_MS);
    expect(done.closed).toBe(true);
    expect(done.merged).toBe(1);
    expect(endsMidClause("I was thinking and")).toBe(true);
    expect(endsMidClause("I was thinking.")).toBe(false);
    expect(bargeBeforeAudio({ replyStarted: false, userSpeaking: true })).toBe("merge");
    expect(bargeBeforeAudio({ replyStarted: true, userSpeaking: true })).toBe("barge");
  });

  it("hides a voice turn and still shows a typed one", () => {
    const messages = [
      { role: "user" as const, content: "what time is it", channel: "voice" as const },
      { role: "assistant" as const, content: "Four.", channel: "voice" as const },
      { role: "user" as const, content: "add milk", channel: "typed" as const },
      { role: "assistant" as const, content: "Added.", channel: "typed" as const },
    ];
    expect(panelMessages(messages, false).map((message) => message.content)).toEqual(["add milk", "Added."]);
    expect(panelMessages(messages, true)).toHaveLength(4);
  });

  it("forces a stale listen window to 60 once and treats byes as whole sentences", () => {
    expect(migrateRelease1016({ listenSeconds: 30 }).listenSeconds).toBe(60);
    expect(migrateRelease1016({ listenSeconds: 45, listenForced60: true }).changed).toBe(false);
    expect(defaultSettings().listenSeconds).toBe(60);
    expect(defaultSettings().showVoiceTranscript).toBe(false);
    expect(defaultSettings().personalityEnabled).toBe(true);
    expect(defaultSettings().turnGapMs).toBe(800);
    for (const line of ["bye", "see ya", "peace out", "gotta go", "Popp Bot bye"]) {
      expect(isStandaloneHangup(line), line).toBe(true);
    }
    expect(isStandaloneHangup("I'll see ya later at the store")).toBe(false);
    expect(planCallChange("homer", "Popp Bot been up since two").kind).toBe("none");
    expect(planCallChange("homer", "bye").kind).toBe("return-to-popp");
  });

  it("hashes speech bytes so identical lengths can be told apart", () => {
    const a = new Uint8Array([1, 2, 3, 4]);
    const b = new Uint8Array([1, 2, 3, 5]);
    expect(audioHash(a)).not.toBe(audioHash(b));
    expect(formatTurnTiming({ speechEnd: 0, transcript: 100, firstToken: 250, ttsRequest: 260, firstByte: 900, playbackStart: 920, playbackEnd: 2000 })).toContain("speechEnd->transcript=100");
    const quiet = new Float32Array(1600);
    expect(audioQuality(quiet)).toBe("quiet");
  });
});
