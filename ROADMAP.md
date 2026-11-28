# Roadmap

Shipped through **1.0.14**. Nothing after that is published until Jamie approves the installer.

Speech is the only work in progress. It can span **1.0.15** through **1.0.20**. Each version below is one installer, in this order.

## On hold

Emotes and MP4 video animations are on hold indefinitely. Do not start them in 1.0.15 or in any later version until Jamie explicitly says to resume.

The still-image poses already in 1.0.14 (wave, listen, think, speak, laugh, salute, shrug, thumbs-up, sleep) stay as they are. This hold does not remove them and does not add video.

## 1.0.15 — the live call

The three failures from the 1.0.14 desk session.

- Use the faster-whisper sidecar. Start it when the app opens, keep it warm, and send turns to it once it is ready. Log spawn, ready (device, model, load time), errors, and stderr. In-app Whisper remains the fallback.
- On a bot call, take no other action. Hang up only for a whole-utterance hang-up phrase, including the casual byes, or when Jamie ends the call in the Grok Bot app. Ignore the other bot, ignore a bare name, and ignore input while the call is producing audio.
- A transfer has to be a complete command at the start of the utterance. A word like "transfer" in the middle of a sentence does not fire. Shorten the wait between the route and the button press.

## 1.0.16 — one turn, then a minute

- End a turn after about 800 ms of silence (700–900, default 800). Merge consecutive segments, allow a clip of 20–30 seconds, and do not send a partial phrase to the model. Transcribe audio already captured while waiting. If Jamie speaks again before the reply audio starts, cancel and merge.
- After a wake, listen for 60 seconds. The timer restarts on each of Jamie's turns and does not run out while Popp Bot is thinking or speaking. A saved value that is not 60 is reset to 60 once. Remove the voice command that changes the duration. "Stop listening", "mute", and "go to sleep" are whole-sentence overrides that stop speech and end the window.

## 1.0.17 — quiet chat, Popp Bot in front

- Voice transcripts and Popp Bot's spoken replies do not appear in this app's chat. They stay in desk.log unless Settings → Show voice transcript is on (default off). Typed chat is unchanged. The Grok Bot app is not touched.
- This window stays the foreground window. Grok Bot comes forward only when Jamie asks, by voice or the Open Grok Bot button. After a call, show and focus Popp Bot again. Focus only. Do not close or change Grok Bot.

## 1.0.18 — hearing and speed

- Widen wake variants that the 1.0.14 log missed, keep the false-wake fixtures, and log a wake-stats line.
- Log one line per turn: speech end, transcript, first model token, first speech request, first audio byte, playback start, playback end.
- Speak the first sentence as soon as it is ready, and request the next sentence while that one plays.
- An optional local GPU voice (Piper or Kokoro) can be evaluated on paper. List any install and its size. Do not install it until Jamie says so. xAI remains the spoken voice.

## 1.0.19 — voice training

- Train from Settings ("Train my voice") and from "Popp Bot, train my voice". Jamie reads several phrases, including the wake word, with a retry when the take is too quiet or noisy. Retrain and delete are both available.
- A speaker embedding is compared by cosine similarity. Jamie is answered by name. A different voice gets a short "Who's this?" and no action. With no profile saved, behavior stays as it is today. Wake, commands, transfers, and hang-ups all check the speaker once a profile exists.
- The profile stays on this PC, encrypted with Electron safeStorage, under `%APPDATA%\Grok UI`. It is never uploaded or written into the log. Any new Python package is listed with its size first and is not installed until Jamie approves.

## 1.0.20 — personality

- Keep the 1.0.14 persona file as the base and back it up before the layer is added. Settings has a personality switch (default on) and an intensity (default medium). Off uses the backed-up prompt.
- Witty, dry, casual, and snarky-but-friendly. Like a person. Never insulting Jamie or anyone else. Spoken replies stay short.
- Learned phrases start empty. A phrase is stored only when Jamie says "Popp Bot, start saying …" or adds it in Settings. "Stop saying …" removes that phrase. "Stop saying that" removes the most recently used or added one. The list is plain JSON under `%APPDATA%\Grok UI`, with no secrets, and the prompt may use at most one phrase in a reply, not every reply.

## Rollback

Each version keeps a settings backup under `%APPDATA%\Grok UI\backups\` before it rewrites `settings.json`. Reinstall the previous setup program to go back. 1.0.14 is the last published installer.
