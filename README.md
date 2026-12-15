# Popp Bot 2.5.0

Popp Bot is a silent secretary for the Grok Bot desktop app. This window never speaks. Voice and conversation happen inside a Grok Bot voice call. The Grok Bot bot named PoppBot is the default voice. The window can be moved, resized, minimized, and maximized. Keep Popp Bot above Grok Bot is on by default, so the Grok Bot window cannot cover it. Always on top is a separate switch and stays off.

The menu (and the tray, and a right-click on the avatar) opens Settings, Scans, Desk, the xAI key, the emote picker, Always on top, Start with Windows, About, and Quit. Desk is the calendar, reminders, orders, weather, the 10-year, email triage, notes, and account connections. The call secretary still does not speak. Email and agenda read-aloud uses the PC voice.

Scans checks Etsy, the Publix weekly ad, and any HTTP or RSS watch you add. eBay is listed and does not call the network yet. Output is `%LOCALAPPDATA%\Grok UI\offload`. Keys and webhook URLs are entered in Scans and stored with Electron safeStorage, not in this repository.

## How it works

1. Say the wake word, "Popp Bot". The overlay brings the Grok Bot window forward, selects PoppBot in the sidebar, and presses **Start voice chat**.
2. Popp Bot keeps listening on the microphone. A finished line goes to the xAI API with the key already saved in Settings, and the model returns an intent. The key is never shown in the window and never written to the log.
3. "Transfer to Homer", or another transfer phrase, presses Hang up, selects that bot, starts a new voice chat, and switches the overlay to that bot's picture.
4. When the microphone and the call audio have both been quiet for the silence setting (60 seconds by default) plus a 3 second grace, it presses Hang up and returns to the idle Popp Bot figure.
5. The window shows the current bot. It connects, listens, talks while call audio is playing, and idles. Settings, or Ctrl+Shift+S, is where the xAI key is replaced. The saved key is not shown.

The app's own speech, turn-taking, and the old after-call handback are off. Wake-word spotting and the voice-activity gate from the earlier desk are still what hear the room.

## Upgrade and rollback

2.5.0 installs over 2.4.0 and the earlier builds in the same folder. The app id stays `com.jamiepopp.grokui`, the uninstall key stays `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\GrokUI`, and the folder stays `%LOCALAPPDATA%\Grok UI`. It does not ask for a new folder, so it does not leave a second copy. The xAI key stays in Credential Manager (`GrokUI/xai`) and settings stay in `%APPDATA%\Grok UI`. Google and Microsoft tokens are a separate safeStorage file and are not in this repository.

The pull request's Windows job uploads the installer as the artifact `GrokBotUI-Setup-2.5.0` (file `GrokBotUI-Setup-2.5.0.exe`).

Grok Bot's call volume is that app's WASAPI audio-session level (`ISimpleAudioVolume`), not the speaker master. The setting goes from 0 to 100 percent. 100 percent is the API ceiling, so the stream is not boosted past its own samples and does not clip. If Grok Bot is not playing, it has no session yet and the level is applied the next time the call is live. Popp Bot's own voice slider is separate and already peaks at a clean limit.

Quit the app and reinstall 1.0.21 to roll back. This repository's last published GitHub release before 2.0.0 is [v1.0.16](https://github.com/jamiepopp12/grok-bot-ui/releases/tag/v1.0.16). Use the 1.0.21 setup when that is the build on the PC.

# Grok Bot UI

Earlier desks answered in this window. 2.0 does not. The notes below describe the 1.x install and the saved files.

This copy is for Jamie's machine. Supreme Leader is one of the Grok Bot agents you can transfer to. Popp Bot is not that agent. The xAI key is typed in the app and stored on the PC. It is not in this repository.

## Rollback

If an older install still has a character file that says "You are Supreme Leader", the app copies it to `%APPDATA%\Grok UI\characters\backups\` before replacing it, and copies `settings.json` into that same folder. To roll back, quit the app, move the `supreme-leader-*.json` backup back to `%APPDATA%\Grok UI\characters\supreme-leader.json`, and move the settings backup back to `%APPDATA%\Grok UI\settings.json` if you want the previous settings file too. The wake map lives in the app, not in that folder.

## Install on Windows

1. Download `GrokBotUI-Setup-1.0.1.exe` from the [latest release](https://github.com/jamiepopp12/grok-bot-ui/releases/latest).
2. Run it. It does not need administrator rights. It installs for your user and adds **Grok Bot UI** to the desktop and the Start menu.
3. Paste an xAI key, then sign in to Grok Bot once.

Sign-in opens `grokbot://app/v1/agent?id=56454737-f1fe-4eeb-846f-de573520f8e8` in the installed Grok Bot app. The desk does not type a prompt into the chat.

## Saying a name

In 2.0 these phrases only drive the Grok Bot call. The overlay does not say them out loud.

A bare name works only as the first word: `Homer`, `Popp Bot`, `Comic`. `Popp` by itself matches nobody. A bare name during a live call is left for that bot. A transfer needs one of the prefixes.

These prefixes work anywhere in the sentence. The name after them can be the wake phrase or an alias:

- transfer to
- transfer me to
- switch to
- call
- go to
- get me
- put me through to

Examples: `transfer to Comic Book Guy`, `switch to Homer`, `put me through to Flanders`.

A hang-up is the whole sentence, not a word in the middle of talk:

- end call
- hang up
- end the call
- goodbye
- that's all

`stop` and `end` by themselves do not hang up. Silence still does, after the number of seconds in Settings, and only when the microphone and the call audio are both quiet. Settings can edit both phrase lists.

## Roadmap

1.0.16 is the speech release. [ROADMAP.md](ROADMAP.md) and [docs/speech-best-practices.md](docs/speech-best-practices.md) describe it. Emotes and MP4 video animations are on hold until Jamie explicitly resumes them.

To roll 1.0.16 back, quit the app, install the 1.0.14 setup again, and copy the settings file from `%APPDATA%\Grok UI\backups\` back to `%APPDATA%\Grok UI\settings.json`. The first launch of 1.0.16 writes that backup before it changes settings.

## Updates

Copies installed from **1.0.1** onward check [GitHub Releases](https://github.com/jamiepopp12/grok-bot-ui/releases) when the app opens and again every two hours. No token is built into the app. A new installer downloads in the background and installs silently when the desk is idle and no call is up, or when the app quits outside a call. A live call is never interrupted. After the relaunch the desk says which version it updated to. Settings shows the current version and has **Check for updates**.

Version **1.0.0** does not look for updates. From 1.0.1 on, it does.

A tag named `v*` (for example `v1.0.1`) runs GitHub Actions on Windows. That build publishes the setup program, `latest.yml`, and the blockmap on the release. The workflow uses the built-in `GITHUB_TOKEN`.
