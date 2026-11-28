# Roadmap

1.0.17 switches listening and speaking to Grok. It is not published. The installer is a private CI artifact until Jamie approves it. Emotes stay on hold.

Shipped through **1.0.14**. Jamie approved the speech work as **1.0.16** and skipped a separate 1.0.15 release. The comparison with Alexa, Google, Picovoice, and the Grok Bot call is in [docs/speech-best-practices.md](docs/speech-best-practices.md).

## On hold

Emotes and MP4 video animations are on hold indefinitely. Do not start them until Jamie explicitly says to resume. The still-image poses already in 1.0.14 stay. This hold does not remove them and does not add video.

## 1.0.16

One installer for the speech work:

- The faster-whisper sidecar starts with the app, stays warm, and takes turns once it is ready. The log records spawn, device, model, CUDA count, and errors. In-app Whisper remains the fallback.
- Per-turn timings, and the next sentence is requested while the current one plays.
- A 60 second listen window. It restarts when Jamie speaks and does not expire while Popp Bot is thinking or speaking. A saved value that is not 60 is reset to 60 once. "Stop listening", "mute", and "go to sleep" are whole sentences and stop speech.
- An 800 ms end-of-turn gap, with another 300 ms when the line is unfinished. Segments inside the gap are one turn.
- Spoken lines stay out of this chat unless Show voice transcript is on.
- Personality is on at medium. Learned phrases start empty.
- A hang-up is a whole sentence, including the casual goodbyes. On a Grok Bot call, nothing else runs.
- A transfer has to start the utterance.
- This window stays in front. Grok Bot comes forward only from an explicit ask or the Open Grok Bot button. After a call, Popp Bot is shown and focused again.
- Wake variants are wider. Voice training stores his takes and lowers his personal threshold.
- Speaker check is implemented and left off until SpeechBrain is installed. Nothing new was installed.

The Grok Bot voice call is still the feel to chase. 1.0.16 is not that duplex stream. The shortfalls are in the speech note.

## Rollback

The first launch of 1.0.16 copies `settings.json` to `%APPDATA%\Grok UI\backups\` before it rewrites the file. To go back, quit the app, install the 1.0.14 setup again, and copy that backup to `%APPDATA%\Grok UI\settings.json`. The 1.0.14 persona is also in `public/characters/backups/popp-bot-1.0.14.json`. Personality off uses that prompt.
