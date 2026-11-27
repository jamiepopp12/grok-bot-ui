# Grok Bot UI

Grok Bot UI V1 is a personal voice desk for Jamie Popp's HP OMEN 16. It listens for **Supreme Leader**, cleans what was said, and places the request in that bot's chat in the Grok Bot desktop app. This copy is for Jamie's own machine. It is not for redistribution.

![Idle](docs/screenshots/idle.png)

![Listening](docs/screenshots/listening.png)

![Speaking](docs/screenshots/talking.png)

## Install

1. Double-click `GrokBotUI-Setup-1.0.0.exe`.
2. Click through the installer. It puts a **Grok Bot UI** icon on the desktop and in the Start menu, and it shows as **Grok Bot UI** in Apps.
3. Open Grok Bot UI. It fills the screen. Use **Window** to leave full screen, and **X** to quit.

The installer does not need administrator rights. It installs under your user account, into the same folder as the previous build (`%LOCALAPPDATA%\Grok UI`), and it keeps the same app id (`com.jamiepopp.grokui`). An existing install upgrades in place. The xAI key stored as `GrokUI/xai` stays put.

## First launch

Two steps.

1. **Paste the xAI key.** It is used to clean up dictation and to speak. Supreme Leader does the thinking inside Grok Bot. Create a key at [console.x.ai](https://console.x.ai/team/default/api-keys).
2. **Sign in to Grok Bot once.** Press **Open Supreme Leader**. That opens `grokbot://app/v1/agent?id=56454737-f1fe-4eeb-846f-de573520f8e8` in the installed Grok Bot app. Sign in there. This desk never asks for or stores that password.

The microphone and speakers stay on the Windows defaults. Wake sensitivity starts on **Loose**. Speech cleanup starts **on**. The wake-phrase check on that second screen is optional: it shows a live transcript, pass or fail, and **Retry**. **Enter the desk** does not wait for it.

The key is stored in **Windows Credential Manager** under `GrokUI/xai`. If Credential Manager cannot be used, the app falls back to Windows DPAPI. The key is never written into a settings file. Settings and logs stay in `%APPDATA%\Grok UI` so the upgrade can find them.

## Daily use

Say **Supreme Leader**, then the request. The desk shows the raw line and the cleaned line, then opens Grok Bot with the cleaned request filled in.

The chat target is the Grok Bot desktop app, not grok.com. There is no public web chat for a Grok Bot agent. The links used are the ones in the Grok Bot deep-link docs:

- Open the agent: `grokbot://app/v1/agent?id=56454737-f1fe-4eeb-846f-de573520f8e8`
- Place the request: `grokbot://app/v1/prompt?id=56454737-f1fe-4eeb-846f-de573520f8e8&text=…`

There is no web page for this chat. The desk does not embed a browser view, and a `grokbot://` address cannot be loaded inside one. Sign-in and the chat both leave this window:

- **Sign in** calls `shell.openExternal` on `grokbot://app/v1/agent?id=56454737-f1fe-4eeb-846f-de573520f8e8`. That brings the installed Grok Bot app to Supreme Leader.
- **Send** calls `shell.openExternal` on `grokbot://app/v1/prompt?id=56454737-f1fe-4eeb-846f-de573520f8e8&text=…`. The Grok Bot docs say that link fills an empty composer and does not send. On Windows the desk then presses Enter in the Grok Bot window.

What works: the microphone, the wake phrase, on-device speech-to-text, the xAI cleanup of that text, and opening Grok Bot on this agent. What does not: reading Supreme Leader's reply out of the Grok Bot window, and therefore speaking that reply. The speech engine is in the app, and it has nothing to say until a reply can be read. The desk does not invent one.

- Type a request and press Enter. Typing works while the room is muted.
- **Mute room** closes the microphone for a call in the room.
- Settings → **Clear conversation** forgets the lines on this desk.
- **Save** sits in the footer of Settings and is always on screen. **Ctrl+S** saves too. The desk confirms with “Settings saved.”

## Wake phrase

Loose matching is the default. It looks at the start of the line and at the last few words, and it accepts the mishears Whisper actually produces: “dream leader”, “supreme leeder”, “the supreme leader”, “supreme lead”, “sup reme leader”, and “seem leader”. It still rejects “supreme court” and a bare “leader”.

The Settings slider is **Strict / Normal / Loose**. Strict drops the wilder mishears. Press **Save** to keep the choice.

The faster-whisper sidecar, when Python can import it, biases the recognizer with the initial prompt “Supreme Leader” and uses the NVIDIA GPU when CUDA is available, otherwise the CPU. The in-app Whisper tiny English model cannot take that prompt: transformers.js accepts a prompt id and then ignores it, and setting a language on that English-only model makes it throw. The in-app path sends no language and no task.

## Voice and cleanup

xAI is for two things: rewriting the raw transcript into a clear request, and speech. The rewrite drops filler and fixes mishears without adding anything or answering. Both lines show on the desk. The toggle is **Clean up speech before sending**.

Supreme Leader's voice is the built-in xAI voice `sirius`, a little fast. It is an original voice, not an impression. Offline, Windows' own voice is the fallback.

## Picture

The large picture is `assets/characters/supreme-leader/avatar.png`, the 256×256 portrait bundled with this install.

The app icon is the original blue mark in `build/icon.png`. It is not the xAI logo.

## Another bot later

Only Supreme Leader ships. The wake map is still a list (`bots/wake-map.json`), so another bot can be added later and come forward on its own wake phrase. This version does not include a second one.

## Updates

Updates stay off unless Settings → **Update feed** has a folder address with `latest.yml`. Leave it blank.

## Uninstall

1. Settings → **Forget keys** if the key should go too.
2. Windows Settings → Apps → **Grok Bot UI** → Uninstall.

Or Start menu → Grok Bot UI → Uninstall.

Uninstall removes the program and the shortcuts. It leaves `%APPDATA%\Grok UI` and the Credential Manager entry `GrokUI/xai`.

## From this folder

Node.js 22.

```bash
npm install
npm test
npm run dev
```

The preview is at http://127.0.0.1:47331. In the browser, Grok Bot cannot be opened. The installed Windows app does that.

`npm run installer:win` builds `release/GrokBotUI-Setup-1.0.0.exe`.
