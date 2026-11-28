# Speech best practices for 1.0.16

The benchmark Jamie set on the call is the feel of the Grok Bot app's own voice call: streaming, low latency, natural turn-taking, and barge-in. That target is his description of the product. Grok Bot does not publish the call's endpoint gap, wake threshold, or latency budget, so those numbers are not cited as official. Where this note says "not published", that is the gap.

Emotes and MP4 animations stay on hold. They are not part of this release.

## What Alexa publishes

Alexa Voice Service `SpeechRecognizer` is the capture interface. A follow-up can enter `ExpectSpeech` without a new wake, and it returns to idle if nobody speaks before `timeoutInMilliseconds`. The HTTP/2 example uses 8000 ms for that follow-up window, not as an end-of-utterance gap.

- Concepts: https://developer.amazon.com/en-US/docs/alexa/alexa-voice-service/avs-speechrecognizer-concepts.html
- ExpectSpeech example (8000 ms): https://developer.amazon.com/en-US/docs/alexa/alexa-voice-service/structure-http2-request.html
- Customer speech outranks Alexa TTS. Barging in on a spoken answer stops that answer: https://developer.amazon.com/en-US/docs/alexa/alexa-voice-service/ux-design-interrupts.html
- Automotive requirements: barge-in while Alexa is speaking, plus a start-of-request sound and an end-of-request sound: https://developer.amazon.com/en-US/docs/alexa/alexa-auto/invoking-alexa.html

Alexa does not publish a single "use 800 ms of silence" rule on those pages. Cloud wake verification is described as the device telling AVS that the interaction was voice-initiated. The public pages above do not publish the on-device false-accept numbers.

## What Google publishes

Google's endpointing papers are about a model deciding the end of the query, not a fixed timer.

- Grid LSTM endpointer, about 100 ms (16%) less latency than their previous model, and a lower false-alarm rate at a 2% false-reject rate: https://research.google/pubs/endpoint-detection-using-grid-long-short-term-memory-networks-for-streaming-speech-recognition/ and the paper PDF https://www.isca-archive.org/interspeech_2017/chang17_interspeech.pdf
- Unified ASR and endpointer, about 120–130 ms less median endpoint latency than separate models: https://research.google/pubs/unified-end-to-end-speech-recognition-and-endpointing-for-fast-and-efficient-speech-systems/ and https://arxiv.org/abs/2211.00786

Those papers do not publish a silence gap Popp Bot can copy. They do say a learned endpointer beats a blind wait, and that latency is the thing to cut.

## What Picovoice and openWakeWord publish

Porcupine sensitivity is 0 to 1. Higher sensitivity misses less and false-accepts more. The default is 0.5.

- https://picovoice.ai/docs/faq/porcupine/
- https://picovoice.ai/docs/api/porcupine-python/

openWakeWord's included models are aimed at a threshold of 0.5, with a stated hope of under 5% false rejects and under 0.5 false accepts per hour. A VAD gate and a higher threshold cut false accepts. That 0.5-per-hour figure is the project's own target, not a lab certificate.

- https://github.com/dscripka/openWakeWord/

## What 1.0.16 does

- End of turn is 800 ms of quiet (700–900, default 800). A transcript that ends on and, but, so, or um waits another 300 ms. That extra wait is our stand-in for adaptive endpointing. It is not a Google endpointer.
- The clip cap is 25 seconds. Pieces that arrive inside the gap are one turn, and the log line is `turn end gap=… merged=N`.
- The first sentence's audio is requested as soon as the sentence is finished, and the next sentence is requested while that one plays.
- A wake plays a short local tick and the existing wake pose before any network call.
- After a wake, the listen window is 60 seconds. It restarts when Jamie speaks and it does not run out while Popp Bot is thinking or speaking. "Stop listening", "mute", and "go to sleep" are whole sentences. They stop speech and end the window.
- On a Grok Bot call, Popp Bot does nothing except a whole-sentence hang-up from Jamie, or the hang-up in that app. A bare name does not hang up. While Popp Bot's own audio is playing, even a hang-up line is dropped. The other bot's audio is not a stream this app can see, so that echo is not cancelled. Speech while Popp Bot's own reply is playing stops that reply (barge-in). Speech before the reply audio starts cancels the reply and stays in the turn.
- When the call ends in Grok Bot, this window is shown and focused again. The earlier "chat left behind the figure" glitch was not reproduced in this environment, so that specific layering claim is untested until the laptop.
- Transfers have to start the utterance. "Transfer" in the middle of a sentence does not fire.
- Voice lines stay out of this chat unless Show voice transcript is on. Typed chat is unchanged.
- Learned phrases start empty. "Start saying …" adds one. "Stop saying that" removes the most recently used or added one.
- Voice training stores his wake takes and lowers his personal wake threshold. "Hello, up, bot" matches. "Hop on the bus" does not. Speaker matching uses cosine similarity at 0.25, the SpeechBrain `verify_batch` default, and only if SpeechBrain is installed. It is not installed. The gate stays open, and Settings says it needs an install. The package was not installed and its size was not measured here.

SpeechBrain, when Jamie approves it: `speechbrain`, `torch`, and `torchaudio`, model `speechbrain/spkrec-ecapa-voxceleb`.

- https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb
- https://speechbrain.readthedocs.io/en/latest/API/speechbrain.inference.speaker.html

The 0.25 cosine default is the library's `SpeakerRecognition.verify_batch` argument. This build did not download the checkpoint.

## Where this still falls short of a Grok Bot call

A Grok Bot voice call is one duplex stream. 1.0.16 is still turn-based: record, then transcribe, then the model, then xAI speech. On the 1.0.14 laptop log, transcription was about 1.3–2.6 seconds and in-app, and xAI speech was about 0.4–1.2 seconds before the first bytes. Streaming the first sentence and starting the sidecar at launch cut the avoidable waits. They do not turn this into that call.

Also still short of that feel:

- No neural endpointer. The gap is a timer. Google's papers are the reason a timer is the wrong long-term tool, and we do not ship their model.
- Barge-in stops Popp Bot's own speech. The browser's echo cancellation is on. There is no separate acoustic echo canceller, and the other bot's audio is not a stream we can subtract. Not published by Alexa as a recipe we implemented.
- Wake is still Whisper text plus a score, not an always-on small detector with a second cloud check. Training makes his score more sensitive. It does not add that second stage.
- The wake tick is a local beep, not the call's own audio. Alexa publishes a start-of-request sound. The Grok call does not publish one, and Jamie's bar is the call itself, which has no separate earcon he asked us to copy. The tick is there so the wake is acknowledged before the network. It is a small sound on purpose.
- Identical xAI clips of 36480 bytes are 95 MP3 frames at 128 kbps and 24 kHz (2.28 seconds), so the same size is the same duration. A short hash is logged so a later log can show whether the audio itself repeated. That hash check has not been confirmed on a live reply.

## Rollback

The first launch of 1.0.16 copies `settings.json` to `%APPDATA%\Grok UI\backups\` before it rewrites the file, and it sets the listen window to 60 once. To go back, quit the app, install the 1.0.14 setup again, and copy the settings backup back to `%APPDATA%\Grok UI\settings.json`. The 1.0.14 persona file is also kept at `public/characters/backups/popp-bot-1.0.14.json`. Personality off uses that prompt text.
