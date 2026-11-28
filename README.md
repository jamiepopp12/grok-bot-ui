# Grok Bot UI

A personal voice desk for Jamie Popp. Popp Bot is the assistant in this window and answers with Grok. Saying a teammate's name, or a transfer phrase, announces the handoff, opens that bot's chat in the Grok Bot app, and presses Call. Ending the call tells that bot it is handing back, hangs up, and Popp Bot says you are back. The overlay stays in its split-screen place.

This copy is for Jamie's machine. Supreme Leader is one of the Grok Bot agents you can transfer to. Popp Bot is not that agent. The xAI key is typed in the app and stored on the PC. It is not in this repository.

## Rollback

If an older install still has a character file that says "You are Supreme Leader", the app copies it to `%APPDATA%\Grok UI\characters\backups\` before replacing it, and copies `settings.json` into that same folder. To roll back, quit the app, move the `supreme-leader-*.json` backup back to `%APPDATA%\Grok UI\characters\supreme-leader.json`, and move the settings backup back to `%APPDATA%\Grok UI\settings.json` if you want the previous settings file too. The wake map lives in the app, not in that folder.

## Install on Windows

1. Download `GrokBotUI-Setup-1.0.1.exe` from the [latest release](https://github.com/jamiepopp12/grok-bot-ui/releases/latest).
2. Run it. It does not need administrator rights. It installs for your user and adds **Grok Bot UI** to the desktop and the Start menu.
3. Paste an xAI key, then sign in to Grok Bot once.

Sign-in opens `grokbot://app/v1/agent?id=56454737-f1fe-4eeb-846f-de573520f8e8` in the installed Grok Bot app. The desk does not type a prompt into the chat.

## Saying a name

A bare name works only as the first word: `Homer`, `Popp Bot`, `Comic`. `Popp` by itself matches nobody.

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

`stop` and `end` by themselves do not hang up. Silence still does, after the number of seconds in Settings. Settings can edit both phrase lists. Switch opens the same transfer as the voice phrase, and Hang up is on the overlay. Neither one minimizes or moves the windows.

## Roadmap

1.0.16 is the speech release. [ROADMAP.md](ROADMAP.md) and [docs/speech-best-practices.md](docs/speech-best-practices.md) describe it. Emotes and MP4 video animations are on hold until Jamie explicitly resumes them.

To roll 1.0.17 back, quit the app, install the 1.0.16 setup again, and copy the settings file from `%APPDATA%\Grok UI\backups\` back to `%APPDATA%\Grok UI\settings.json`. The first launch of 1.0.17 writes that backup before it switches listening to Grok.

## Updates

Copies installed from **1.0.1** onward check [GitHub Releases](https://github.com/jamiepopp12/grok-bot-ui/releases) when the app opens and again every two hours. No token is built into the app. A new installer downloads in the background and installs silently when the desk is idle and no call is up, or when the app quits outside a call. A live call is never interrupted. After the relaunch the desk says which version it updated to. Settings shows the current version and has **Check for updates**.

Version **1.0.0** does not look for updates. From 1.0.1 on, it does.

A tag named `v*` (for example `v1.0.1`) runs GitHub Actions on Windows. That build publishes the setup program, `latest.yml`, and the blockmap on the release. The workflow uses the built-in `GITHUB_TOKEN`.
