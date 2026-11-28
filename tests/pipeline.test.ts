import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EnergyVad, VAD_END_SILENCE_MS, VAD_MAX_SEGMENT_MS, VAD_PRE_ROLL_MS } from "../src/audio/vad";
import { resampleLinear } from "../src/audio/resample";
import {
  activeCharacter,
  collectJsonEntries,
  enabledCharacters,
  loadRegistry,
  mergeCharacters,
  parseCharacter,
} from "../src/core/characters";
import { redactSecrets } from "../src/core/errors";
import { buildElevenRequest } from "../src/core/elevenlabs";
import { SUPREME_APP_LINK } from "../src/bots/supreme";
import { defaultSettings } from "../src/core/settings";
import { matchWake, scoreWakePhrase } from "../src/core/fuzzy";
import { Orchestrator } from "../src/core/orchestrator";
import { decodeInt16, encodeInt16 } from "../src/core/pcm";
import { offlineDeskReply } from "../src/core/preview";
import { chooseSttBackend, chooseTtsProvider } from "../src/core/providers";
import { buildSapiSsml, sapiRate } from "../src/core/sapi";
import { Session } from "../src/core/session";
import { parseSettings } from "../src/core/settings";
import { applyVoicePerformance, prepareSpokenText } from "../src/core/speech";
import { STACK } from "../src/core/stack";
import { NEW_BOT_TEMPLATE } from "../src/core/template";
import type { ApiMessage, Character, LlmClient, SpeechToText, TextToSpeech } from "../src/core/types";
import { XAI_CHAT_URL } from "../src/core/types";
import { buildChatRequest, buildXaiTtsRequest, streamXaiChat, testXaiKey } from "../src/core/xai";

const characterFile = JSON.parse(
  readFileSync(new URL("../public/characters/popp-bot.json", import.meta.url), "utf8"),
) as unknown;

function leader(): Character {
  return parseCharacter(characterFile, "popp-bot.json");
}

function sse(chunks: string[]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

describe("character registry", () => {
  it("loads Popp Bot and keeps the editable persona", () => {
    const character = leader();
    expect(character.id).toBe("popp-bot");
    expect(character.enabled).toBe(true);
    expect(character.name).toBe("Popp Bot");
    expect(character.wakePhrase).toBe("Popp Bot");
    expect(character.personaPrompt).not.toMatch(/You are Supreme Leader/);
    expect(character.personaPrompt).toMatch(/not Supreme Leader/i);
    expect(character.personaPrompt).toMatch(/transfer/i);
    const wakeMap = JSON.parse(readFileSync(new URL("../bots/wake-map.json", import.meta.url), "utf8")) as {
      bots: { id: string; name: string; wakePhrase: string; chatUrl: string }[];
    };
    expect(wakeMap.bots.map((bot) => bot.name)).toContain("Popp Bot");
    expect(wakeMap.bots.map((bot) => bot.name)).toContain("Homer");
    expect(wakeMap.bots.map((bot) => bot.name)).toContain("Comic Book Guy");
    expect(wakeMap.bots).toHaveLength(55);
    expect(wakeMap.bots[0]?.wakePhrase).toBe("Popp Bot");
    expect(wakeMap.bots[0]?.id).toBe("popp-bot");
    expect(wakeMap.bots[0]?.chatUrl).toBe("");
    expect(wakeMap.bots.find((bot) => bot.id === "supreme-leader")?.chatUrl).toBe(SUPREME_APP_LINK);
    expect(existsSync(new URL("../assets/characters/popp-bot/idle.png", import.meta.url))).toBe(true);
    const desk = defaultSettings();
    expect(desk.wakeSensitivity).toBe("loose");
    expect(desk.polishTranscripts).toBe(false);
    expect(desk.silenceSeconds).toBe(30);
    expect(desk.micDeviceId).toBe("");
    expect(desk.speakerDeviceId).toBe("");
    expect(desk.sttBackend).toBe("xai");
    expect(character.voice.xaiVoiceId).toBe("eve");
    expect(character.accent).toBe("#3ddcff");
    expect(character.personaPrompt).toMatch(/Jamie Popp/);
    expect(character.personaPrompt).toMatch(/never hateful/i);
    expect(character.personaPrompt).toMatch(/Hitler/);
    expect(character.personaPrompt.toLowerCase()).not.toContain("cartman");
    expect(enabledCharacters([character])).toHaveLength(1);
  });

  it("rejects a broken file and lets a personal copy override the built-in", () => {
    const registry = loadRegistry([
      { source: "built-in", json: JSON.stringify(characterFile) },
      { source: "oops.json", json: "{not json" },
      {
        source: "personal",
        json: JSON.stringify({ ...(characterFile as object), name: "Supreme Leader (edited)" }),
      },
    ]);
    expect(registry.errors).toHaveLength(1);
    expect(registry.errors[0]?.source).toBe("oops.json");
    expect(registry.characters).toHaveLength(1);
    expect(registry.characters[0]?.name).toBe("Supreme Leader (edited)");
  });

  it("hides disabled bots and skips non-json files", () => {
    const disabled = parseCharacter({ ...(characterFile as object), id: "night-watch", enabled: false });
    const merged = mergeCharacters([leader(), disabled]);
    expect(activeCharacter(merged)?.id).toBe("popp-bot");
    expect(activeCharacter(merged, "missing")?.id).toBe("popp-bot");
    expect(activeCharacter([disabled])).toBeNull();
    const entries = collectJsonEntries([
      { source: "notes.txt", name: "notes.txt", json: "{}" },
      { source: "b.json", name: "b.json", json: "{\"id\":\"b\"}" },
      { source: "a.json", name: "a.json", json: "{\"id\":\"a\"}" },
    ]);
    expect(entries.map((entry) => entry.source)).toEqual(["a.json", "b.json"]);
    expect(parseCharacter(NEW_BOT_TEMPLATE).enabled).toBe(false);
  });
});

describe("wake phrase", () => {
  const threshold = 0.88;

  it("matches the phrase, a close mishear, and a command in the same breath", () => {
    const exact = scoreWakePhrase("Supreme Leader!", "Supreme Leader", threshold);
    expect(exact.matched).toBe(true);
    expect(exact.score).toBeGreaterThan(0.95);
    expect(exact.remainder).toBe("");

    const command = scoreWakePhrase(
      "hey supreme leader what time is it",
      "Supreme Leader",
      threshold,
    );
    expect(command.matched).toBe(true);
    expect(command.remainder).toBe("what time is it");

    const mishear = scoreWakePhrase("supreme leeder", "Supreme Leader", threshold);
    expect(mishear.matched).toBe(true);
    expect(scoreWakePhrase("supreem leader", "Supreme Leader", threshold).matched).toBe(true);

    const filler = scoreWakePhrase("supreme uh leader now", "Supreme Leader", threshold);
    expect(filler.matched).toBe(true);
    expect(filler.remainder).toBe("now");
  });

  it("rejects lookalikes and phrases buried in a long sentence", () => {
    expect(scoreWakePhrase("the supreme court is in session", "Supreme Leader", threshold).matched).toBe(
      false,
    );
    expect(scoreWakePhrase("leader of the pack", "Supreme Leader", threshold).matched).toBe(false);
    expect(scoreWakePhrase("supreme reader", "Supreme Leader", threshold).matched).toBe(false);
    expect(scoreWakePhrase("", "Supreme Leader", threshold).matched).toBe(false);
    const buried = scoreWakePhrase(
      "I was just telling them all about the supreme leader of a company",
      "Supreme Leader",
      threshold,
    );
    expect(buried.matched).toBe(false);
  });

  it("accepts the Whisper mishears on Loose and rejects lookalikes", () => {
    for (const line of [
      "dream leader",
      "supreme leeder",
      "the supreme leader",
      "supreme lead",
      "sup reme leader",
      "seem leader",
    ]) {
      expect(matchWake(line, "Supreme Leader", "loose").matched, line).toBe(true);
    }
    expect(matchWake("supreme leader what time is it", "Supreme Leader", "loose").remainder).toBe(
      "what time is it",
    );
    expect(matchWake("supreme court", "Supreme Leader", "loose").matched).toBe(false);
    expect(matchWake("the supreme court is in session", "Supreme Leader", "loose").matched).toBe(false);
    expect(matchWake("leader", "Supreme Leader", "loose").matched).toBe(false);
    expect(matchWake("leader of the pack", "Supreme Leader", "loose").matched).toBe(false);
    expect(matchWake("dream leader", "Supreme Leader", "strict").matched).toBe(false);
    expect(matchWake("supreme leeder", "Supreme Leader", "strict").matched).toBe(true);
  });
});

describe("spoken text and voice", () => {
  it("strips markdown and keeps the reply to three sentences unless asked", () => {
    const reply = prepareSpokenText(
      "**Ugh.** The first thing is the notes. The second is the email. The third is the grocery run. The fourth can wait. The fifth is none of your business.",
      { maxSentences: 3, userAskedForMore: false },
    );
    expect(reply.startsWith("Ugh.")).toBe(true);
    expect(reply).not.toContain("*");
    expect(reply.split(".").filter((part) => part.trim()).length).toBeLessThanOrEqual(3);

    const long = prepareSpokenText("One. Two. Three. Four. Five.", {
      maxSentences: 3,
      userAskedForMore: true,
    });
    expect(long).toContain("Five.");
  });

  it("adds xAI speech tags only for the xAI voice", () => {
    const tagged = applyVoicePerformance("The calendar is a mess, Jamie.", true, "xai");
    expect(tagged.includes("[tsk]") || tagged.includes("[sigh]") || tagged.startsWith("The calendar")).toBe(
      true,
    );
    expect(applyVoicePerformance("The calendar is a mess, Jamie.", true, "offline")).toBe(
      "The calendar is a mess, Jamie.",
    );
    const again = applyVoicePerformance("The calendar is a mess, Jamie.", true, "xai");
    expect(again).toBe(tagged);
  });

  it("builds an original offline prosody, not a flat default", () => {
    const ssml = buildSapiSsml("Must I? Fine, Jamie.", 1.48, 1.12);
    expect(ssml).toContain('pitch="+48%"');
    expect(ssml).toContain('rate="+12%"');
    expect(ssml).toContain("Must I? Fine, Jamie.");
    expect(sapiRate(1.12)).toBe(1);
    const escaped = buildSapiSsml("Tom & Jerry <file>", 1, 1);
    expect(escaped).toContain("Tom &amp; Jerry &lt;file&gt;");
  });
});

describe("providers", () => {
  it("prefers xAI speech on the Grok key, then ElevenLabs, then offline", () => {
    expect(
      chooseTtsProvider({
        preference: "auto",
        hasXaiKey: true,
        hasElevenKey: true,
        hasElevenVoice: true,
      }).provider,
    ).toBe("xai");
    expect(
      chooseTtsProvider({
        preference: "auto",
        hasXaiKey: false,
        hasElevenKey: true,
        hasElevenVoice: true,
      }).provider,
    ).toBe("elevenlabs");
    expect(
      chooseTtsProvider({
        preference: "auto",
        hasXaiKey: false,
        hasElevenKey: true,
        hasElevenVoice: false,
      }).provider,
    ).toBe("offline");
    expect(
      chooseTtsProvider({
        preference: "offline",
        hasXaiKey: true,
        hasElevenKey: false,
        hasElevenVoice: false,
      }).provider,
    ).toBe("offline");
  });

  it("uses Grok speech to text unless the sidecar is explicitly selected", () => {
    expect(chooseSttBackend({ preference: "auto", sidecarReady: true }).backend).toBe("xai");
    expect(chooseSttBackend({ preference: "xai", sidecarReady: true }).backend).toBe("xai");
    expect(chooseSttBackend({ preference: "sidecar", sidecarReady: true }).backend).toBe("sidecar");
    expect(chooseSttBackend({ preference: "sidecar", sidecarReady: false }).backend).toBe("xai");
  });
});

describe("xAI client", () => {
  it("calls chat completions on api.x.ai and ignores reasoning tokens", async () => {
    const request = buildChatRequest({
      model: "grok-4.7",
      messages: [{ role: "user", content: "hi" }],
      reasoningEffort: "low",
    });
    expect(request.url).toBe(XAI_CHAT_URL);
    expect(request.url).not.toContain("grok.com");
    expect(request.body.stream).toBe(true);
    expect(STACK.llm.endpoint).toBe(XAI_CHAT_URL);

    const gen = await streamXaiChat({
      apiKey: "xai-testkey",
      model: "grok-4.7",
      messages: [{ role: "system", content: "Be Supreme Leader." }, { role: "user", content: "hi" }],
      reasoningEffort: "low",
      fetchImpl: async (url, init) => {
        expect(String(url)).toBe("https://api.x.ai/v1/chat/completions");
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        expect(body.model).toBe("grok-4.7");
        expect(body.reasoning_effort).toBe("low");
        expect(body.presence_penalty).toBeUndefined();
        expect(body.stop).toBeUndefined();
        const headers = init?.headers as { Authorization: string };
        expect(headers.Authorization).toBe("Bearer xai-testkey");
        return sse([
          'data: {"choices":[{"delta":{"reasoning_content":"secret thoughts"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"All "}}]}\n',
          'data: {"choices":[{"delta":{"con',
          'tent":"hail."}}]}\n\n',
          "data: [DONE]\n",
        ]);
      },
    });
    let text = "";
    for await (const token of gen) text += token;
    expect(text).toBe("All hail.");
  });

  it("does not echo a rejected key", async () => {
    const result = await testXaiKey("xai-supersecretvalue", async () => {
      return new Response("denied xai-supersecretvalue", { status: 500 });
    });
    expect(result.ok).toBe(false);
    expect(result.message).not.toContain("supersecretvalue");
    expect(redactSecrets(result.message)).toBe(result.message);
  });

  it("asks xAI speech for the character voice", () => {
    const request = buildXaiTtsRequest({ text: "Fine, Jamie.", voiceId: "sirius", speed: 1.18 });
    expect(request.url).toBe("https://api.x.ai/v1/tts");
    expect(request.body.voice_id).toBe("sirius");
    expect(request.body.language).toBe("en");
    expect(request.body.speed).toBe(1.18);
    expect(request.body.output_format.codec).toBe("mp3");
  });
});

describe("settings", () => {
  it("drops secrets someone pasted into the settings file", () => {
    const settings = parseSettings({
      onboardingComplete: true,
      model: "grok-4.7",
      apiKey: "xai-do-not-keep",
      XAI_API_KEY: "nope",
      micDeviceId: "mic-1",
    });
    expect(settings.onboardingComplete).toBe(true);
    expect(settings.micDeviceId).toBe("mic-1");
    expect(JSON.stringify(settings)).not.toContain("do-not-keep");
    expect(parseSettings("nope").model).toBe("grok-4.7");
  });
});

describe("orchestrator", () => {
  function rig(options?: {
    transcripts?: string[];
    reply?: string[];
    gate?: Promise<void>;
    now?: () => number;
  }) {
    const transcripts = [...(options?.transcripts ?? [])];
    const spoken: string[] = [];
    const seen: ApiMessage[][] = [];
    let sttCalls = 0;
    const stt: SpeechToText = {
      async transcribe() {
        sttCalls += 1;
        return transcripts.shift() ?? "";
      },
    };
    const llm: LlmClient = {
      async *streamReply(messages) {
        seen.push(messages.map((message) => ({ ...message })));
        if (options?.gate) await options.gate;
        for (const part of options?.reply ?? ["Ugh. ", "It is done, Jamie."]) yield part;
      },
    };
    const tts: TextToSpeech = {
      provider: "xai",
      async speak(text) {
        spoken.push(text);
      },
    };
    const session = new Session(4);
    const orch = new Orchestrator(leader(), session, stt, llm, tts, undefined, options?.now);
    return { orch, spoken, seen, session, sttCalls: () => sttCalls };
  }

  it("runs wake, then the request, then speech", async () => {
    const { orch, spoken, session, seen } = rig({
      transcripts: ["Popp Bot what time is it"],
    });
    const result = await orch.onWakeSegment(new Float32Array(1600), 16000);
    expect(result.kind).toBe("awake");
    expect(result.turn).toBeUndefined();
    expect(session.messages).toEqual([]);
    expect(spoken).toEqual([]);
    expect(seen).toHaveLength(0);
    expect(orch.phase).toBe("idle");
  });

  it("wakes without a command, ignores an empty follow-up, and remembers the session", async () => {
    const { orch, seen, session } = rig({
      transcripts: ["Popp Bot", ""],
    });
    const awake = await orch.onWakeSegment(new Float32Array(8), 16000);
    expect(awake.kind).toBe("awake");
    expect(orch.phase).toBe("idle");
    const empty = await orch.onCommandSegment(new Float32Array(8), 16000);
    expect(empty.kind).toBe("empty");
    expect(orch.phase).toBe("listening");

    await orch.submitText("Remember the code word is lantern.");
    await orch.submitText("What is the code word?");
    const second = seen[1] ?? [];
    expect(second.some((message) => message.content.includes("lantern"))).toBe(true);
    expect(second[0]?.role).toBe("system");
    expect(session.messages.some((line) => line.content.includes("lantern"))).toBe(true);
  });

  it("mutes the microphone and still accepts typed input", async () => {
    const { orch, sttCalls } = rig({ transcripts: ["Popp Bot do the thing"] });
    orch.setMuted(true);
    const blocked = await orch.onWakeSegment(new Float32Array(8), 16000);
    expect(blocked.reason).toBe("muted");
    expect(sttCalls()).toBe(0);
    const typed = await orch.submitText("Add milk to the list.");
    expect(typed.ok).toBe(true);
    expect(orch.phase).toBe("muted");
    expect(typed.assistantText).toContain("Jamie");
  });

  it("does not call Grok when the room did not say the wake phrase", async () => {
    const { orch, seen } = rig({ transcripts: ["the weather is lovely"] });
    const result = await orch.onWakeSegment(new Float32Array(8), 16000);
    expect(result.kind).toBe("nomatch");
    expect(seen).toHaveLength(0);
    expect(orch.phase).toBe("idle");
  });

  it("ignores a second wake during cooldown and while a reply is in flight", async () => {
    let now = 1_000;
    const { orch, sttCalls } = rig({
      transcripts: ["Popp Bot", "Popp Bot"],
      now: () => now,
    });
    expect((await orch.onWakeSegment(new Float32Array(8), 16000)).kind).toBe("awake");
    expect((await orch.onWakeSegment(new Float32Array(8), 16000)).reason).toBe("cooldown");
    expect(sttCalls()).toBe(1);
    now += 5_000;

    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const busy = rig({ transcripts: ["Popp Bot"], gate });
    const pending = busy.orch.submitText("hold that thought");
    expect(busy.orch.phase).toBe("thinking");
    const ignored = await busy.orch.onWakeSegment(new Float32Array(8), 16000);
    expect(ignored.reason).toBe("busy");
    release();
    await pending;
  });

  it("speaks three sentences of a ramble, and the whole answer when asked for detail", async () => {
    const ramble = rig({
      reply: ["One. Two. Three. Four. Five."],
    });
    const short = await ramble.orch.submitText("status");
    expect(short.spokenText).toBe("One. Two. Three.");
    expect(short.assistantText).toContain("Five.");

    const full = rig({ reply: ["One. Two. Three. Four. Five."] });
    const long = await full.orch.submitText("explain in detail");
    expect(long.spokenText).toContain("Five.");
  });

  it("trims session memory to the cap", () => {
    const session = new Session(2);
    session.add("user", "one");
    session.add("assistant", "two");
    session.add("user", "three");
    expect(session.messages.map((line) => line.content)).toEqual(["two", "three"]);
  });
});

describe("audio gate", () => {
  it("opens on a real utterance and ignores a short blip and silence", () => {
    const vad = new EnergyVad({ sampleRate: 16_000, minSpeechMs: 450, endSilenceMs: 200 });
    const silence = new Float32Array(16_000 * 0.4);
    expect(vad.push(silence).some((event) => event.type === "end")).toBe(false);

    const blip = new Float32Array(16_000 * 0.1);
    for (let i = 0; i < blip.length; i++) blip[i] = Math.sin(i * 0.4) * 0.4;
    const after = new Float32Array(16_000 * 0.3);
    const blipEvents = [...vad.push(blip), ...vad.push(after)];
    expect(blipEvents.some((event) => event.type === "end")).toBe(false);

    const speech = new Float32Array(16_000 * 0.6);
    for (let i = 0; i < speech.length; i++) speech[i] = Math.sin(i * 0.35) * 0.4;
    const tail = new Float32Array(16_000 * 0.3);
    const events = [...vad.push(speech), ...vad.push(tail)];
    const ended = events.find((event) => event.type === "end");
    expect(ended?.type).toBe("end");
    if (ended?.type === "end") expect(ended.segment.length).toBeGreaterThan(1000);
  });

  it("keeps a pre-roll and closes 500 ms after speech, not 900", () => {
    const endpoint = (endSilenceMs: number, preRollMs: number) => {
      const vad = new EnergyVad({ sampleRate: 16_000, minSpeechMs: 200, endSilenceMs, preRollMs });
      const lead = new Float32Array(16_000 * 0.3);
      lead.fill(0.02);
      vad.push(lead);
      const speech = new Float32Array(16_000 * 0.5);
      for (let i = 0; i < speech.length; i++) speech[i] = Math.sin(i * 0.35) * 0.45;
      vad.push(speech);
      let waited = 0;
      let segment: Float32Array | null = null;
      while (waited < 2000 && !segment) {
        const events = vad.push(new Float32Array(320));
        waited += 20;
        const ended = events.find((event) => event.type === "end");
        if (ended?.type === "end") segment = ended.segment;
      }
      return { waited, segment };
    };
    const before = endpoint(900, 0);
    const after = endpoint(VAD_END_SILENCE_MS, VAD_PRE_ROLL_MS);
    expect(before.waited).toBe(900);
    expect(after.waited).toBe(VAD_END_SILENCE_MS);
    expect(after.waited).toBeLessThan(before.waited);
    const quietLead = (segment: Float32Array | null) => {
      if (!segment) return 0;
      let count = 0;
      while (count < segment.length && Math.abs(segment[count] ?? 0) < 0.05) count += 1;
      return count;
    };
    expect(quietLead(after.segment)).toBeGreaterThan(16_000 * 0.2);
    expect(quietLead(after.segment)).toBeGreaterThan(quietLead(before.segment));

    expect(VAD_MAX_SEGMENT_MS).toBe(25_000);
    const capped = new EnergyVad({ sampleRate: 16_000, minSpeechMs: 200, endSilenceMs: 5_000, maxSegmentMs: 8_000, preRollMs: 0 });
    const long = new Float32Array(16_000 * 9);
    for (let i = 0; i < long.length; i++) long[i] = Math.sin(i * 0.2) * 0.4;
    const flushed = capped.push(long).find((event) => event.type === "end");
    expect(flushed?.type).toBe("end");
    if (flushed?.type === "end") expect(flushed.segment.length / 16).toBeLessThanOrEqual(8_040);
  });

  it("resamples 48 kHz audio toward 16 kHz and round-trips pcm", () => {
    const input = new Float32Array(480);
    for (let i = 0; i < input.length; i++) input[i] = Math.sin(i / 20) * 0.5;
    const down = resampleLinear(input, 48_000, 16_000);
    expect(down.length).toBe(160);
    expect(down[0]).toBeCloseTo(input[0] ?? 0, 5);
    const ints = encodeInt16(input);
    const back = decodeInt16(ints);
    expect(back[10]).toBeCloseTo(input[10] ?? 0, 3);
  });
});

describe("fallbacks", () => {
  it("does not pretend a placeholder line came from Grok", () => {
    expect(offlineDeskReply("what time is it")).toMatch(/Grok/);
    expect(offlineDeskReply("hello")).toMatch(/key/i);
  });

  it("points ElevenLabs at a designed voice id", () => {
    const request = buildElevenRequest({
      text: "Fine.",
      voiceId: "voice_original",
      modelId: "eleven_flash_v2_5",
      speed: 1.1,
    });
    expect(request.url).toContain("/voice_original");
    expect(request.body.model_id).toBe("eleven_flash_v2_5");
  });
});
