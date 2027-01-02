import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Character, Settings } from "../../core/types";
import { POPP_VOICE_CHAIN } from "../../core/popp-voice";
import { formatCheckedAt } from "../../core/update-gate";
import { getBridge, type UpdateStatus } from "../bridge";
import { listAudioDevices } from "../audio/mic";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Slider } from "./ui/slider";
import { Switch } from "./ui/switch";
import { Textarea } from "./ui/textarea";
import { Emblem } from "./Emblem";
import { ExternalLink } from "./ExternalLink";
import { XAI_CONSOLE_URL } from "../../core/external-link";

export function SettingsDialog({
  open,
  onOpenChange,
  character,
  settings,
  onSettings,
  onChanged,
  onClear,
  onTestVoice,
  onTrainVoice,
  keepListening = false,
  focusKey = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  character: Character;
  settings: Settings;
  onSettings: (settings: Settings) => void;
  onChanged: () => void;
  onClear: () => void;
  onTestVoice: (preview: { poppVoice: string; roboticEffect: number }) => void;
  onTrainVoice?: () => void;
  keepListening?: boolean;
  focusKey?: boolean;
}) {
  const bridge = getBridge();
  const [xai, setXai] = useState("");
  const [eleven, setEleven] = useState("");
  const [note, setNote] = useState("");
  const [phrases, setPhrases] = useState<string[]>([]);
  const [phraseDraft, setPhraseDraft] = useState("");
  const [voiceTrainNote, setVoiceTrainNote] = useState("");
  const [toast, setToast] = useState("");
  const [checking, setChecking] = useState(false);
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [draft, setDraft] = useState(settings);
  const [voices, setVoices] = useState<{ name: string }[]>([]);
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => {
    if (!open) return;
    setDraft(settings);
    setToast("");
    void bridge.updateStatus().then(setUpdate);
    void bridge.listVoices().then((rows) => setVoices(rows.map((row) => ({ name: row.name }))));
    void bridge.getPersonality().then((book) => setPhrases(book.phrases.map((phrase) => phrase.text)));
    void bridge.voiceStatus().then((status) => setVoiceTrainNote(status.needsInstall ? status.note : "Speaker check is on."));
    void listAudioDevices()
      .then((devices) => {
        setInputs(devices.inputs);
        setOutputs(devices.outputs);
      })
      .catch(() => undefined);
  }, [open, settings, bridge]);

  useEffect(() => {
    if (!open || !focusKey) return;
    const timer = window.setTimeout(() => document.getElementById("xai-key")?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, [open, focusKey]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 1600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const apply = async (next: Settings) => {
    setDraft(next);
    await bridge.saveSettings(next);
    if (next.launchAtStartup !== settings.launchAtStartup) await bridge.setLaunchAtStartup(next.launchAtStartup);
    onSettings(next);
    setToast("Saved");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="settings-sheet"
        style={{ ["--accent" as string]: "#3ddcff" }}
        footer={
          <p className="text-center text-sm text-white/70" data-testid="settings-status">
            {toast || "Changes save as you go."}
          </p>
        }
      >
        <p className="text-[10px] tracking-[0.34em] text-[var(--accent)] uppercase">Popp Bot</p>
        <DialogTitle className="mt-1">Settings</DialogTitle>
        <DialogDescription>Popp Bot does not speak. It opens and transfers voice calls in the Grok Bot app. Paste a key below to replace the one already saved on this PC.</DialogDescription>
        <div className="mt-5 space-y-4">
          <section className="settings-panel flex items-center gap-4">
            <Emblem className="popp-portrait-settings" />
            <div>
              <p className="text-[10px] tracking-[0.28em] text-[var(--accent)] uppercase">Assistant</p>
              <h3 className="font-display text-2xl leading-none text-[#f4f7fb]">Popp Bot</h3>
              <p className="setting-hint">This window only listens. PoppBot in the Grok Bot app is the voice.</p>
            </div>
          </section>

          <Panel eyebrow="Voice" title="How Popp Bot sounds">
            <Field label="Windows voice" htmlFor="popp-voice">
              <select id="popp-voice" className="field" value={draft.poppVoice} onChange={(event) => void apply({ ...draft, poppVoice: event.target.value })}>
                <option value="">Auto · Guy, Christopher, Ryan, then David. Cloud voice is Leo.</option>
                {POPP_VOICE_CHAIN.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
                {voices
                  .filter((voice) => !POPP_VOICE_CHAIN.some((name) => voice.name.startsWith(name) || name.startsWith(voice.name)))
                  .map((voice) => (
                    <option key={voice.name} value={voice.name}>{voice.name}</option>
                  ))}
              </select>
            </Field>
            <Field label="Spoken with" htmlFor="voice-provider">
              <select id="voice-provider" className="field" value={draft.ttsProvider} onChange={(event) => void apply({ ...draft, ttsProvider: event.target.value as Settings["ttsProvider"] })}>
                <option value="offline">Offline Windows voice</option>
                <option value="auto">Automatic: xAI, then ElevenLabs, then offline</option>
                <option value="xai">xAI speech ({character.voice.xaiVoiceId})</option>
                <option value="elevenlabs">ElevenLabs designed voice</option>
              </select>
            </Field>
            <div>
              <div className="setting-row">
                <Label htmlFor="robot">Voice sheen</Label>
                <span className="text-sm text-white/70">{draft.roboticEffect < 0.04 ? "Off" : draft.roboticEffect < 0.2 ? "Subtle" : "Stronger"}</span>
              </div>
              <Slider
                id="robot"
                className="mt-3"
                min={0}
                max={0.3}
                step={0.01}
                value={[draft.roboticEffect]}
                onValueChange={(value) => {
                  const next = { ...draftRef.current, roboticEffect: value[0] ?? draftRef.current.roboticEffect };
                  draftRef.current = next;
                  setDraft(next);
                }}
                onValueCommit={() => void apply(draftRef.current)}
              />
            </div>
            <div>
              <div className="setting-row">
                <Label htmlFor="voice-volume">Voice volume</Label>
                <span className="text-sm text-white/70">{Math.round(draft.voiceVolume * 100)}%</span>
              </div>
              <p className="setting-hint">100% is full volume after a clean peak limit. It does not change the Windows volume.</p>
              <Slider
                id="voice-volume"
                className="mt-3"
                min={0}
                max={1}
                step={0.05}
                value={[draft.voiceVolume]}
                onValueChange={(value) => {
                  const next = { ...draftRef.current, voiceVolume: value[0] ?? draftRef.current.voiceVolume };
                  draftRef.current = next;
                  setDraft(next);
                }}
                onValueCommit={() => void apply(draftRef.current)}
              />
            </div>
            <div>
              <div className="setting-row">
                <Label htmlFor="call-volume">Grok Bot call volume</Label>
                <span className="text-sm text-white/70">{Math.round((draft.callVolume ?? 1) * 100)}%</span>
              </div>
              <p className="setting-hint">Sets Grok Bot's WASAPI session to this level. 100% is the ceiling. Windows rejects anything higher, and extra sample gain would clip.</p>
              <Slider
                id="call-volume"
                className="mt-3"
                min={0}
                max={1}
                step={0.05}
                value={[draft.callVolume ?? 1]}
                onValueChange={(value) => {
                  const next = { ...draftRef.current, callVolume: value[0] ?? 1 };
                  draftRef.current = next;
                  setDraft(next);
                }}
                onValueCommit={() => {
                  void apply(draftRef.current);
                  void bridge.applyCallVolume(draftRef.current.callVolume ?? 1);
                }}
              />
            </div>
            <div>
              <div className="setting-row">
                <Label htmlFor="reaction-cooldown">Reaction cooldown</Label>
                <span className="text-sm text-white/70">{draft.reactionCooldownSec ?? 18}s</span>
              </div>
              <p className="setting-hint">One spoken reaction, then this long of a pause. Transfers are never held for it.</p>
              <Slider
                id="reaction-cooldown"
                className="mt-3"
                min={15}
                max={20}
                step={1}
                value={[draft.reactionCooldownSec ?? 18]}
                onValueChange={(value) => {
                  const next = { ...draftRef.current, reactionCooldownSec: value[0] ?? 18 };
                  draftRef.current = next;
                  setDraft(next);
                }}
                onValueCommit={() => void apply(draftRef.current)}
              />
            </div>
            <div className="setting-row">
              <div>
                <p className="text-sm text-[#f4f7fb]">Roaming avatar</p>
                <p className="setting-hint">Walks the bottom of the screen when idle. Listening, talking, and transfers hold still.</p>
              </div>
              <Switch checked={draft.roamAvatar !== false} aria-label="Roaming avatar" onCheckedChange={(checked) => {
                const next = { ...draftRef.current, roamAvatar: checked };
                draftRef.current = next;
                setDraft(next);
                void apply(next);
              }} />
            </div>
            <div className="setting-row">
              <div>
                <p className="text-sm text-[#f4f7fb]">Pin avatar</p>
                <p className="setting-hint">Stops the walk and keeps him in the settled spot.</p>
              </div>
              <Switch checked={draft.roamPinned === true} aria-label="Pin avatar" onCheckedChange={(checked) => {
                const next = { ...draftRef.current, roamPinned: checked };
                draftRef.current = next;
                setDraft(next);
                void apply(next);
              }} />
            </div>
            <div>
              <div className="setting-row">
                <Label htmlFor="doze-after">Sleep after</Label>
                <span className="text-sm text-white/70">{draft.dozeAfterSec === 0 ? "Off" : `${Math.round(draft.dozeAfterSec / 60)} min`}</span>
              </div>
              <p className="setting-hint">No speech, click, or call for this long and Popp Bot dozes. He still listens for his name.</p>
              <Slider
                id="doze-after"
                className="mt-3"
                min={0}
                max={600}
                step={30}
                value={[draft.dozeAfterSec]}
                onValueChange={(value) => {
                  const next = { ...draftRef.current, dozeAfterSec: value[0] ?? draftRef.current.dozeAfterSec };
                  draftRef.current = next;
                  setDraft(next);
                }}
                onValueCommit={() => void apply(draftRef.current)}
              />
            </div>
            <Button type="button" variant="ghost" onClick={() => onTestVoice({ poppVoice: draft.poppVoice, roboticEffect: draft.roboticEffect })}>
              Test voice
            </Button>
          </Panel>

          <Panel eyebrow="Listening" title="Microphone">
            <div>
              <Label>Wake sensitivity</Label>
              <div className="seg mt-2" role="group" aria-label="Wake sensitivity">
                {(["strict", "normal", "loose"] as const).map((value) => (
                  <button key={value} type="button" aria-pressed={draft.wakeSensitivity === value} onClick={() => void apply({ ...draft, wakeSensitivity: value })}>
                    {value[0]?.toUpperCase()}
                    {value.slice(1)}
                  </button>
                ))}
              </div>
            </div>
            <Row label="Clean up speech before a message" hint="Uses the xAI key when one is saved.">
              <Switch checked={draft.polishTranscripts} onCheckedChange={(checked) => void apply({ ...draft, polishTranscripts: checked })} />
            </Row>
            <div>
              <div className="setting-row">
                <Label htmlFor="listen-timeout">Popp Bot listen timeout</Label>
                <span className="text-sm text-white/70">{draft.listenSeconds <= 0 ? "Off" : `${draft.listenSeconds}s`}</span>
              </div>
              <p className="setting-hint">Silence before Popp Bot waits for his name again. Speech and replies start it over. Say “go to sleep” to end it now. The call hang-up timer below is separate.</p>
              <Slider
                id="listen-timeout"
                className="mt-3"
                min={0}
                max={600}
                step={10}
                value={[draft.listenSeconds]}
                onValueChange={(value) => {
                  const next = { ...draftRef.current, listenSeconds: value[0] ?? 60 };
                  draftRef.current = next;
                  setDraft(next);
                }}
                onValueCommit={() => void apply(draftRef.current)}
              />
            </div>
            <p className="setting-hint" data-testid="keep-listening">
              Keep listening this session: {keepListening ? "On" : "Off"}. Say “keep listening” to turn it on until you quit. It is not saved.
            </p>
            <Row label="Speak send confirmations">
              <Switch checked={draft.speakConfirmations} onCheckedChange={(checked) => void apply({ ...draft, speakConfirmations: checked })} />
            </Row>
            <Field label="Microphone" htmlFor="mic">
              <select id="mic" className="field" value={draft.micDeviceId} onChange={(event) => void apply({ ...draft, micDeviceId: event.target.value })}>
                <option value="">System default</option>
                {inputs.map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>{device.label || "Microphone"}</option>
                ))}
              </select>
            </Field>
            <Field label="Speaker" htmlFor="speaker">
              <select id="speaker" className="field" value={draft.speakerDeviceId} onChange={(event) => void apply({ ...draft, speakerDeviceId: event.target.value })}>
                <option value="">System default</option>
                {outputs.map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>{device.label || "Speaker"}</option>
                ))}
              </select>
            </Field>
          </Panel>

          <Panel eyebrow="Personality" title="How he talks">
            <Row label="Personality" hint="Off uses the 1.0.14 prompt. On is witty, dry, and never insulting.">
              <Switch checked={draft.personalityEnabled} onCheckedChange={(checked) => void apply({ ...draft, personalityEnabled: checked })} />
            </Row>
            <div>
              <Label>Intensity</Label>
              <div className="seg mt-2" role="group" aria-label="Personality intensity">
                {(["low", "medium", "high"] as const).map((value) => (
                  <button key={value} type="button" aria-pressed={draft.personalityIntensity === value} onClick={() => void apply({ ...draft, personalityIntensity: value })}>
                    {value[0]?.toUpperCase()}
                    {value.slice(1)}
                  </button>
                ))}
              </div>
            </div>
            <Row label="Show voice transcript" hint="Off keeps spoken lines out of this chat. They stay in desk.log.">
              <Switch checked={draft.showVoiceTranscript} onCheckedChange={(checked) => void apply({ ...draft, showVoiceTranscript: checked })} />
            </Row>
            <Field label="Learned phrases" htmlFor="new-phrase" hint="Starts empty. Say “start saying …” or add one here.">
              <Input id="new-phrase" value={phraseDraft} onChange={(event) => setPhraseDraft(event.target.value)} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="ghost" onClick={() => {
                const text = phraseDraft.trim();
                if (!text) return;
                const next = [...phrases.filter((item) => item.toLowerCase() !== text.toLowerCase()), text];
                setPhrases(next);
                setPhraseDraft("");
                void bridge.savePersonality({ phrases: next.map((item) => ({ text: item, addedAt: Date.now(), usedAt: Date.now() })) });
              }}>Add phrase</Button>
              <Button type="button" variant="ghost" onClick={() => onTrainVoice?.()}>Train my voice</Button>
            </div>
            {phrases.length === 0 ? <p className="setting-hint">No learned phrases.</p> : null}
            {phrases.map((phrase) => (
              <div key={phrase} className="flex items-center justify-between gap-3">
                <p className="text-sm text-white/80">{phrase}</p>
                <Button type="button" variant="ghost" onClick={() => {
                  const next = phrases.filter((item) => item !== phrase);
                  setPhrases(next);
                  void bridge.savePersonality({ phrases: next.map((item) => ({ text: item, addedAt: Date.now(), usedAt: Date.now() })) });
                }}>Remove</Button>
              </div>
            ))}
            <p className="setting-hint">{voiceTrainNote}</p>
          </Panel>

          <Panel eyebrow="Calls" title="Transfers and hang-up">
            <p className="setting-hint">A transfer phrase plus a bot name hangs up and starts that bot&apos;s voice chat. Silence hang-up waits this many seconds with no microphone speech and no call audio, then 3 more seconds.</p>
            <div>
              <div className="setting-row">
                <Label htmlFor="silence">Silence hang-up</Label>
                <span className="text-sm text-white/70">{draft.silenceSeconds}s</span>
              </div>
              <Slider
                id="silence"
                className="mt-3"
                min={10}
                max={120}
                step={5}
                value={[draft.silenceSeconds]}
                onValueChange={(value) => {
                  const next = { ...draftRef.current, silenceSeconds: value[0] ?? 60 };
                  draftRef.current = next;
                  setDraft(next);
                }}
                onValueCommit={() => void apply(draftRef.current)}
              />
            </div>
            <div>
              <div className="setting-row">
                <Label htmlFor="caller-quiet">Quiet caller hang-up</Label>
                <span className="text-sm text-white/70">{draft.callerQuietSec <= 0 ? "Off" : `${draft.callerQuietSec}s`}</span>
              </div>
              <p className="setting-hint">During a live call, end it when Jamie has not spoken for this long. The bot talking does not keep the call up.</p>
              <Slider
                id="caller-quiet"
                className="mt-3"
                min={0}
                max={180}
                step={15}
                value={[draft.callerQuietSec]}
                onValueChange={(value) => {
                  const next = { ...draftRef.current, callerQuietSec: value[0] ?? 30 };
                  draftRef.current = next;
                  setDraft(next);
                }}
                onValueCommit={() => void apply(draftRef.current)}
              />
            </div>
            <div>
              <div className="setting-row">
                <Label htmlFor="mic-gate">Mic noise gate</Label>
                <span className="text-sm text-white/70">{draft.micGate.toFixed(2)}</span>
              </div>
              <p className="setting-hint">Higher ignores more room noise so silence is not treated as speech.</p>
              <Slider
                id="mic-gate"
                className="mt-3"
                min={0.02}
                max={0.2}
                step={0.01}
                value={[draft.micGate]}
                onValueChange={(value) => {
                  const next = { ...draftRef.current, micGate: value[0] ?? 0.08 };
                  draftRef.current = next;
                  setDraft(next);
                }}
                onValueCommit={() => void apply(draftRef.current)}
              />
            </div>
            <Field label="Transfer phrases" htmlFor="transfer-phrases" hint="One prefix per line.">
              <Textarea id="transfer-phrases" rows={5} value={draft.transferPhrases} onChange={(event) => setDraft({ ...draft, transferPhrases: event.target.value })} onBlur={() => void apply(draftRef.current)} />
            </Field>
            <Field label="Hang-up phrases" htmlFor="hangup-phrases" hint="The whole sentence must match one line.">
              <Textarea id="hangup-phrases" rows={4} value={draft.hangupPhrases} onChange={(event) => setDraft({ ...draft, hangupPhrases: event.target.value })} onBlur={() => void apply(draftRef.current)} />
            </Field>
            <Field label="Call button names" htmlFor="call-names">
              <Input id="call-names" value={draft.callButtonNames} onChange={(event) => setDraft({ ...draft, callButtonNames: event.target.value })} onBlur={() => void apply(draftRef.current)} />
            </Field>
            <Field label="Hang up button names" htmlFor="hangup-names">
              <Input id="hangup-names" value={draft.hangupButtonNames} onChange={(event) => setDraft({ ...draft, hangupButtonNames: event.target.value })} onBlur={() => void apply(draftRef.current)} />
            </Field>
            <p className="text-sm text-white/70">
              Call {draft.learnedCall ? "learned" : "not learned"} · Hang up {draft.learnedHangup ? "learned" : "not learned"}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="ghost" onClick={() => void learn("call")}>Learn Call</Button>
              <Button type="button" variant="ghost" onClick={() => void learn("hangup")}>Learn Hang up</Button>
              <Button type="button" variant="ghost" onClick={() => void bridge.discoverUia().then((result) => setNote(result.message))}>Log buttons</Button>
            </div>
            {note ? <p className="text-sm text-white/75">{note}</p> : null}
          </Panel>

          <Panel eyebrow="This PC" title="Window and updates">
            <p className="setting-hint">A live call brings the Grok Bot app forward. Popp Bot stays in this window. Nothing is resized.</p>
            <Row label="Launch when Windows starts">
              <Switch checked={draft.launchAtStartup} onCheckedChange={(checked) => void apply({ ...draft, launchAtStartup: checked })} />
            </Row>
            <div className="update-readout" data-testid="update-status">
              <p>Version {update?.currentVersion || "1.0.16"}</p>
              <p>Last check {formatCheckedAt(update?.checkedAt ?? "")}</p>
              <p>{update?.message || "Idle until the installed app checks."}</p>
            </div>
            <Button
              type="button"
              variant="ghost"
              disabled={checking}
              onClick={() => {
                setChecking(true);
                void bridge.checkForUpdates().then((status) => {
                  setUpdate(status);
                  setChecking(false);
                });
              }}
            >
              {checking ? "Checking…" : "Check now"}
            </Button>
          </Panel>

          <Panel eyebrow="Keys" title="xAI">
            <Field label="xAI API key" htmlFor="xai-key" hint="Stored on this PC. The saved key is never shown.">
              <Input id="xai-key" type="password" autoComplete="off" value={xai} placeholder="Paste a new key to replace the saved one" onChange={(event) => setXai(event.target.value)} />
            </Field>
            <p className="setting-hint">
              Create a key at{" "}
              <ExternalLink className="underline" href={XAI_CONSOLE_URL}>
                console.x.ai
              </ExternalLink>
              .
            </p>
            <Field label="ElevenLabs key, optional" htmlFor="eleven-key">
              <Input id="eleven-key" type="password" autoComplete="off" value={eleven} placeholder="Only if you designed a voice there" onChange={(event) => setEleven(event.target.value)} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="ghost" onClick={() => void storeKeys()}>Test and store key</Button>
              <Button type="button" variant="danger" onClick={() => void bridge.forgetSecrets().then(() => { setNote("Keys forgotten on this PC."); onChanged(); })}>Forget keys</Button>
              <Button type="button" variant="ghost" onClick={onClear}>Clear conversation</Button>
            </div>
          </Panel>
        </div>
      </DialogContent>
    </Dialog>
  );

  async function learn(which: "call" | "hangup") {
    setNote(which === "call" ? "Click Call in Grok Bot." : "Click Hang up in Grok Bot.");
    const result = await bridge.learnUia(which);
    setNote(result.message);
    if (!result.ok || !result.button) return;
    const next = { ...draftRef.current, ...(which === "call" ? { learnedCall: result.button } : { learnedHangup: result.button }) };
    await apply(next);
  }

  async function storeKeys() {
    if (xai.trim()) {
      const checked = await bridge.testXai(xai.trim());
      setNote(checked.message);
      if (!checked.ok) return;
      await bridge.saveSecret("xai", xai.trim());
      setXai("");
    }
    if (eleven.trim()) {
      const checked = await bridge.testEleven(eleven.trim());
      setNote(checked.message);
      if (!checked.ok) return;
      await bridge.saveSecret("elevenlabs", eleven.trim());
      setEleven("");
    }
    onChanged();
    setNote((current) => current || "Key stored on this PC.");
  }
}

function Panel({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return (
    <section className="settings-panel">
      <p className="text-[10px] tracking-[0.28em] text-[var(--accent)] uppercase">{eyebrow}</p>
      <h3 className="font-display mt-1 text-xl text-[#f4f7fb]">{title}</h3>
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  );
}

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint ? <p className="setting-hint">{hint}</p> : null}
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="setting-row">
      <div>
        <p className="text-sm text-[#f4f7fb]">{label}</p>
        {hint ? <p className="setting-hint">{hint}</p> : null}
      </div>
      {children}
    </div>
  );
}
