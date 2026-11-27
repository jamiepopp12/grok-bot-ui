# Grok Bot UI

A personal voice desk for Jamie Popp. It listens for **Supreme Leader**, cleans what was said, and opens that chat in the Grok Bot desktop app.

This copy is for Jamie's machine. The Supreme Leader bot id and portrait are part of the app and are public in this repository. The xAI key is typed in the app and stored on the PC. It is not in this repository.

## Install on Windows

1. Download `GrokBotUI-Setup-1.0.1.exe` from the [latest release](https://github.com/jamiepopp12/grok-bot-ui/releases/latest).
2. Run it. It does not need administrator rights. It installs for your user and adds **Grok Bot UI** to the desktop and the Start menu.
3. Paste an xAI key, then sign in to Grok Bot once.

Sign-in opens `grokbot://app/v1/agent?id=56454737-f1fe-4eeb-846f-de573520f8e8` in the installed Grok Bot app. A request opens the matching `grokbot://app/v1/prompt` link, which fills the composer. There is no web page for this chat, and the desk does not read the reply back, so it does not speak that reply.

## Updates

Copies installed from **1.0.1** onward check [GitHub Releases](https://github.com/jamiepopp12/grok-bot-ui/releases) when the app opens and again every three hours. No token is built into the app. A new installer downloads in the background. When it is ready, the desk shows **Update ready** and **Restart** installs it. Settings shows the current version and has **Check for updates**.

Version **1.0.0** does not look for updates. From 1.0.1 on, it does.

A tag named `v*` (for example `v1.0.1`) runs GitHub Actions on Windows. That build publishes the setup program, `latest.yml`, and the blockmap on the release. The workflow uses the built-in `GITHUB_TOKEN`.
