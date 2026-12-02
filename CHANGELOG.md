# Changelog

## 2.0.0

Popp Bot no longer speaks. It opens, transfers, and hangs up voice calls in the Grok Bot desktop app, and shows a click-through overlay.

- A wake word brings Grok Bot forward, selects PoppBot, and presses Start voice chat.
- "Transfer to" plus a bot name hangs up, selects that sidebar bot, starts a new voice chat, and switches the overlay avatar.
- Silence hang-up defaults to 60 seconds with no microphone speech and no call audio, then a 3 second grace.
- The app's own voice, turn-taking, and after-call handback are off.
- The installer replaces 1.0.21 in the same folder (`%LOCALAPPDATA%\Grok UI`) and keeps the xAI key. The CI artifact is `GrokBotUI-Setup-2.0.0`.

Rollback: quit the app and reinstall 1.0.21.
