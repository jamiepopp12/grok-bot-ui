# Changelog

## 2.5.0

One status pill now comes strictly from Grok Bot's real Windows UI Automation state: Idle when Hang up is absent or the UIA tree is not ready, Muted when Hang up is present and Mute is toggled on, and Live only when Hang up is present and unmuted. Fake Live states, assume-live fallbacks, and stuck error banners are removed; notices auto-clear.

Transfers are serialized through one state machine with bounded timeouts that handles the End and chat modal (including retry when the first click is ignored), waits for the full bot name in partial speech (~1.2 s silence or final transcript), ignores "Message X and tell him..." lines, and always opens wake-map deep links for offscreen bots. Mute and unmute stay in sync with Grok Bot's TogglePattern without "mute held" log spam. The avatar shows the bot Jamie is actually talking to and returns to Popp Bot when idle.

Popp Bot walks across the full widescreen window without cropping. The baked-in zzz overlay is removed from the sleep clip, the idle caption reads "Idle...", and EmotePlayer uses smooth muted loop playback. Windows audio session volume lookup finds Grok Bot's real audio session (fixing the -1 miss) and raises it to 100% without gain above unity, while preserving the 0.08 mic noise gate. Stand-in tests cover the new modal, lag, stuck-hangup, and mute-toggle scenarios.

The CI artifact is `GrokBotUI-Setup-2.5.0`. It is a private test installer. This build does not publish a release.

## 2.4.2

The window stays above Grok Bot and can be dragged, minimized, maximized, and closed. Roaming no longer makes the title bar ignore the mouse, which is why the X, mute, and drag had stopped working. Mute by click or by "mute yourself" sets the Grok Bot audio session to 0 as well as pressing Grok Bot's mute control. "Unmute yourself" restores the saved level. A transfer hangs up, then clicks the next bot behind this window: Grok Bot is shown without being brought in front. "Transfer me back to Popp Bot" is a transfer. The microphone meter is sixteen bars. The drawn mouth circle and the speech squiggles are gone. Idle, Connecting, and Live are twice as large. There is no new 4K walk video. The only transparent emotes are 240 by 320, so the picture is not slid across the window in place of a walk.

The CI artifact is `GrokBotUI-Setup-2.4.2`. It is a private test installer. This build does not publish a release.

## 2.4.1

Popp Bot is large and centered again, and the picture is not flipped. Idle, Connecting, and Live sit in the upper left of the window. Jamie talking moves the five-bar microphone meter, with Mute immediately to its right. Only his mouth moves while he is talking, following the call audio. The wave line under his feet and the halo ring are gone. "Mute yourself" presses that same button. Roaming walks the full width of the window without mirroring him. An emote waits for the shared rest frame before the next clip starts. The CPSC recall scan remembers the whole catalog, so the same recalls are not reported as new every 15 minutes.

The CI artifact is `GrokBotUI-Setup-2.4.1`. It is a private test installer. This build does not publish a release.

## 2.4.0

Scans run inside Popp Bot, grouped by bot. Etsy (Betsy and Popp Custom Creations), Publix (BOGO), health weather, hurricane and rain, obituaries, rates, and the news feeds that can be fetched without a login are on the schedule. Signed-in browser jobs stay listed under “Stays with the bot.” The obituary check asks grok-4.3 by default, and only a widely known death wakes Grim Reaper immediately. If that key is missing or the monthly cap is hit, obituaries and the other optional news feeds wait for one digest at 7 PM ET. Rule alerts such as a new Etsy order, a Publix BOGO, a weather warning, or a rate move still wake right away. Optional grok-4.3 calls have a per-scan switch and a monthly cap. Results go to `%LOCALAPPDATA%\Grok UI\offload`. A webhook and a desktop notification fire only when a rule marks something important. API keys, tokens, and webhook secrets stay in the Windows secure store.

Etsy checks every 5 minutes. Obituaries, news, weather, health, and rates use the faster schedules in the Scan menu, and each one can be edited there. met.no and the RSS feeds are fetched with conditional requests, and grok-4.3 only sees items that have not been seen before. The menu shows the expected monthly cost of those new items, and the higher figure if every run called the model. Scans wait while a call is waking, live, or transferring, and they yield between runs so the call poll stays on time. A transfer ignores the call it is leaving for a moment, so the Start button that appears after hang-up does not end the new call. "Message Comic Book Guy" is not a transfer. The portrait follows the chat that is actually live, and it returns to Popp Bot only after the call has been idle for two seconds. Popp Bot's own picture has no frame, and the navy box in his emote clips is removed. Another bot's portrait keeps a gold frame. A spoken line plays one existing emote, then waits. "Message Comic Book Guy" is still not a transfer. WFTV, ClickOrlando, and the Tampa Bay Times use their current feeds. Variety obituaries come from the tag feed, because the old category feed is empty.

The CI artifact is `GrokBotUI-Setup-2.4.0`.

## 2.3.8

The status is one pill: Zzz while dimmed and asleep, Idle, Connecting with a seconds count, Live only when the call is detected, Transferring to the chosen bot, or Heard for two seconds. A ring around the avatar follows the microphone. Every phase change is written to the desk log.

The CI artifact is `GrokBotUI-Setup-2.3.8`.

## 2.3.7

A missing Start voice chat button during wake is treated as a live call after a second and a half. Window lookup follows the Grok Bot process, not the window title, and says why the list is empty. Speech heard before the call is live is kept and matched when the call starts. Transfer lines such as "send me to Homer" match, including a slurred name. The big name under the avatar, the drive-error note, and the microphone warning are no longer drawn in the middle of the window.

The CI artifact is `GrokBotUI-Setup-2.3.7`.

## 2.3.6

A live Grok Bot 1.10.1 call is recognized from End call, Hang up, Mute, Unmute, Voice chat in progress, or Return to the voice chat, including a popup. The window shows Idle, Connecting, or Live. Say hang up, end call, or go idle to leave the call and doze. A live call also ends after 30 seconds without Jamie speaking.

The CI artifact is `GrokBotUI-Setup-2.3.6`.

## 2.3.5

A clear transfer updates this window and hangs up before Grok Bot is launched. Popp Bot stays above the Grok Bot window the whole time, without taking the keyboard, and the microphone keeps running through the transfer. Turning off Always on top does not clear that cover. If Grok Bot paints above this window, it is put back behind without taking the keyboard. Partials that arrive during the transfer are still recorded.

Popp Bot also dozes after two and a half minutes of quiet, still listening for his name. During a call he follows who is talking. A transfer pops in that bot's portrait. Speech is normalized to a full clean level, with a volume slider that does not change Windows volume.

The CI artifact is `GrokBotUI-Setup-2.3.5`.

## 2.3.4

The taskbar, tray, window, and installer icon is a close-up of Popp Bot's head, not the full figure. The small circles in the window use that same crop. The emote player still shows the whole body.

The CI artifact is `GrokBotUI-Setup-2.3.4`.

## 2.3.3

Emote clips play at 60 frames per second and crossfade when they change. A clear transfer phrase hangs up before the xAI call. While a call is up, Popp Bot stays above the Grok Bot window without taking the keyboard, and that pin drops when the call ends.

The CI artifact is `GrokBotUI-Setup-2.3.3`.

## 2.3.2

The console.x.ai link on the first-run screen and in Settings opens in the system browser. Only https addresses leave the window.

The CI artifact is `GrokBotUI-Setup-2.3.2`.

## 2.3.1

The teal ring mark is gone. The portrait is used on the first-run screen, the title bar, About, Settings, and the window, tray, and installer icons. Emote clips are not force-muted, so a clip that has sound plays at the voice-volume setting. The clips shipped today have no audio track.

The CI artifact is `GrokBotUI-Setup-2.3.1`.

## 2.3.0

The name on the window, tray, menus, installer, and shortcuts is Popp Bot. The first-run screen shows that name once and does not tell Jamie to paste a key in a paragraph. Right-click on the title bar no longer re-raises the window, and a tray right-click does not also restore it. The window has a custom title bar, an app menu, a right-click menu on the avatar, and the same choices in the tray. Settings, the xAI key, emotes, always-on-top, start with Windows, about, and quit are in each menu. Always on top stays off until it is turned on. Menus and dialogs sit above the avatar. The emote picker groups all manifest clips by category, including dance and hero. A random idle emote, off by default, plays a gesture, dance, or hero clip. Wake and call behavior are unchanged.

The CI artifact is `GrokBotUI-Setup-2.3.0`.

## 2.2.0

The window, taskbar, and installer icon are Popp Bot's portrait. Popp Bot plays pre-rendered emote clips for idle, listening, talking, and thinking, and shows the still portrait if a clip is missing. The install folder, app id, and saved xAI key are unchanged.

The CI artifact is `GrokBotUI-Setup-2.2.0`.

## 2.1.0

PopBot is a normal window again. The name on the window, tray, installer, and Start menu is PopBot. The install folder, app id, and saved xAI key stay where 2.0.0 left them.

The 2.0 window was stuck above other programs because `secretaryChrome()` set `alwaysOnTop`, and `createWindow` applied that with `setAlwaysOnTop(true, "screen-saver")`. Call actions then set it again at the `floating` level. 2.1.0 turns that off. The window has a title bar, and it can be moved, resized, minimized, and maximized.

The CI artifact is `GrokBotUI-Setup-2.1.0`.

## 2.0.0

Popp Bot no longer speaks. It opens, transfers, and hangs up voice calls in the Grok Bot desktop app, and shows a click-through overlay.

- A wake word brings Grok Bot forward, selects PoppBot, and presses Start voice chat.
- "Transfer to" plus a bot name hangs up, selects that sidebar bot, starts a new voice chat, and switches the overlay avatar.
- Silence hang-up defaults to 60 seconds with no microphone speech and no call audio, then a 3 second grace.
- The app's own voice, turn-taking, and after-call handback are off.
- The installer replaces 1.0.21 in the same folder (`%LOCALAPPDATA%\Grok UI`) and keeps the xAI key. The CI artifact is `GrokBotUI-Setup-2.0.0`.

Rollback: quit the app and reinstall 1.0.21.
