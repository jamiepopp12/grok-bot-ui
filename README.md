# Jarvis Desk

A personal, always-on voice station for Jamie Popp's HP OMEN 16. One character is on duty in this version: **Supreme Leader**, a theatrical desk dictator who is bratty for a second and then actually helps.

This copy is for Jamie's own machine. It is not for redistribution and not a store app.

![Idle](docs/screenshots/idle.png)

![Listening](docs/screenshots/listening.png)

![Speaking](docs/screenshots/talking.png)

## Install

1. Double-click `JarvisDesk-Setup-1.0.0.exe`.
2. Click through the installer. It puts a **Jarvis Desk** icon on the desktop and in the Start menu.
3. Open Jarvis Desk. It fills the screen. Use **Window** to leave full screen, and **X** to quit.

The installer does not need administrator rights. It installs under your user account.

## First launch

The first screen asks for four things:

1. **xAI API key.** This is how the desk talks to Grok. Create one at [console.x.ai](https://console.x.ai/team/default/api-keys) (API Keys → Create API key). Copy it immediately. The console shows it only once. You also need API credits on that account; a new account often starts with a small amount.
2. **ElevenLabs key (optional).** Leave it blank unless you designed your own voice there.
3. **Microphone and speaker.** Pick the OMEN's mic and the speakers or headset you want. The bar should move when you talk.
4. **Wake phrase test.** Say **Supreme Leader** once. You can skip this and try again later.

On the last step you can turn on **Launch when Windows starts**. The desk then comes up with Windows.

The key is stored in **Windows Credential Manager** (search the Start menu for "Credential Manager" and look for `JarvisDesk/xai`). If that is unavailable, the app falls back to Windows DPAPI encryption. The key is never written into a settings file or into this project folder.

## Daily use

- Say **Supreme Leader**. The orb brightens. Then say the request and stop talking. The desk transcribes it, asks Grok, shows the reply as a chat bubble, and speaks it.
- You can also type and press Enter. Typing works even while the room is muted.
- **Mute room** closes the microphone. Use it when a Teams call is happening in the room so the desk does not wake up. Click it again when the call is over.
- The conversation is remembered until you clear it or quit the app. Settings → **Clear conversation** starts fresh.
- Settings also holds the Grok model (default `grok-4.7`), wake strictness, devices, and voice choice.

Replies are kept short on purpose: one to three sentences, unless you ask for a list, steps, or more detail.

## Voice

Supreme Leader's voice is original. It is not an impression of any actor or existing character, and the app will not do one.

- **Default:** xAI speech, built-in voice `sirius` (a playful character voice), played a little fast, with an occasional `[tsk]` or `[sigh]` so the line starts bratty and then lands the answer. Same xAI key as the chat. No second account.
- **Your own voice:** design an original voice in the xAI console and put its id in the character file as `xaiVoiceId`. Or set `"provider": "elevenlabs"` and paste a voice id you designed at ElevenLabs. Do not upload a recording of a real person or an existing character.
- **Offline, no extra key:** Windows' own voice, pitched up and sped slightly, so the desk still talks with only the xAI key (or with no key at all, for the short placeholder lines).

If xAI speech fails, the desk tries ElevenLabs when that is configured, then the Windows voice.

## How listening works

The wake phrase is not a cloud service and it is not a cloned wake-word product.

1. A local energy gate stays on. It ignores a quiet room and only opens when someone is actually speaking, so the heavy recognizer is not running every second.
2. When a short stretch of speech ends, a local speech model transcribes it.
3. A strict matcher looks for the wake phrase from that character's file. It wants the words near the start of the sentence, in order, and it rejects lookalikes such as "supreme court" or "supreme reader". The strictness slider in Settings moves the bar.
4. The microphone is closed while Supreme Leader is speaking, so the desk does not wake on its own voice.
5. The mute button is the real switch for a noisy room or a Teams call.

**Speech-to-text.** The app prefers [faster-whisper](https://github.com/SYSTRAN/faster-whisper) when Python on the machine can import it. On the OMEN it uses the NVIDIA GPU if PyTorch can see CUDA, and the CPU otherwise. The sidecar is `sidecar/faster_whisper_server.py`.

If faster-whisper is not installed, the app uses Whisper tiny (English) inside the window. That model downloads once, about 75 MB, with a progress line, and is cached on the PC. The desk still types and talks before that download finishes; wake and dictation start working when the bar disappears.

To turn on the GPU path later, in a terminal:

```bat
py -3 -m pip install faster-whisper torch
```

Restart Jarvis Desk. Settings will mention faster-whisper when the sidecar is available. A new character does not need a new trained wake model. Change `wakePhrase` in its file.

## Add another bot

You do not change the program. Each bot is one JSON file.

1. Open Settings → **Open characters folder**.
2. That folder is `%APPDATA%\Jarvis Desk\characters`.
3. The app drops `TEMPLATE.json` (left disabled) and a copy of `supreme-leader.json` you can edit.
4. Copy the template, give it a new `id`, set `"enabled": true`, and fill in the name, wake phrase, colors, and persona.
5. Restart Jarvis Desk. If more than one bot is enabled, the first one in the folder is on duty. Turn the others to `"enabled": false` until you want them.

A character file looks like this:

```json
{
  "id": "night-watch",
  "name": "Night Watch",
  "enabled": false,
  "wakePhrase": "Night Watch",
  "wakeThreshold": 0.88,
  "cooldownMs": 1600,
  "tagline": "Quiet hours.",
  "personaPrompt": "You are Night Watch, an original calm night assistant for Jamie Popp. Be brief and kind. Never use slurs or real-world extremist references. Spoken replies are one to three sentences unless he asks for more.",
  "voice": {
    "provider": "auto",
    "xaiVoiceId": "lux",
    "xaiSpeed": 0.95,
    "useSpeechTags": false,
    "elevenLabsVoiceId": "",
    "elevenLabsModel": "eleven_flash_v2_5",
    "offlinePitch": 0.9,
    "offlineRate": 0.95,
    "offlineVoiceHints": ["Microsoft David"],
    "designNotes": "A built-in xAI voice, or an original voice id you designed. Not a clone."
  },
  "accent": "#8d7cff",
  "accentSecondary": "#e7b547",
  "emblem": "crown-seal",
  "maxSpokenSentences": 3
}
```

`personaPrompt` is the whole personality. Edit it in the file. Supreme Leader's prompt already tells him to stay comedic, loyal, and never hateful: no slurs, no Nazi or Hitler content, no real-world extremist references. Keep new bots on that side of the line.

There is no public API for Grok Bot assistants. Jarvis Desk calls Grok through the normal xAI chat API with that persona. It does not log into grok.com.

## Uninstall

1. If you want the key gone too, open Jarvis Desk → Settings → **Forget keys** first.
2. Windows Settings → Apps → Jarvis Desk → Uninstall.

Or use Start menu → Jarvis Desk → Uninstall Jarvis Desk.

Uninstall removes the program and the desktop icon. It does not remove `%APPDATA%\Jarvis Desk` (your character edits and conversation settings) or the Credential Manager entry if you skipped Forget keys. Delete that folder yourself if you want every trace gone, and delete `JarvisDesk/xai` in Credential Manager.

## If something is wrong

| What you see | What to do |
| --- | --- |
| Key was rejected | Make a new key at console.x.ai. Confirm the account has credits. Paste the whole key. |
| The orb never wakes | Mute might be on. Raise your voice, or lower Wake strictness in Settings. The phrase is **Supreme Leader**, near the start of the sentence. |
| "Downloading the speech model" sits there | The PC needs the internet once. Leave it. After that, wake works offline of the model host. |
| No speech, text is fine | Check the speaker in Settings. xAI speech uses the same key as chat. Offline voice needs the Windows speech engine, which is already on Windows 11. |
| It wakes during a call | Hit **Mute room** before the call. |
| Grok is slow to start the sentence | `grok-4.7` always thinks a little. The desk asks for the low effort setting so it stays short. The orb shows Considering while that happens. |
| A character file is ignored | Settings will not hide a broken file forever: the message names the file. `id` is lowercase with hyphens. `enabled` must be `true`. Colors are `#rrggbb`. |

Logs, without your key and without the words you said, are in `%APPDATA%\Jarvis Desk\logs\jarvis.log`.

## For someone who wants to run it from this folder

You need Node.js 22.

```bash
npm install
npm test
npm run dev
```

The preview opens at http://127.0.0.1:47331 . In the browser, replies are in-character placeholders. Grok and Credential Manager run in the installed Windows app (`npm run desktop` on Windows, after `npm run build`).

`npm run installer:win` on Windows builds `release/JarvisDesk-Setup-1.0.0.exe`. From Linux, `npm run pack:win` builds the Windows app folder and `makensis installer/jarvis.nsi` wraps it. GitHub Actions on `windows-latest` builds the installer as well (`.github/workflows/windows.yml`).

Tests cover character loading, the wake matcher, session memory, and the wake → speech-to-text → Grok → speech pipeline with stand-in services. They do not call xAI.
