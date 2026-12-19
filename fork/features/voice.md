# Voice mode

Branch `tkstang/voice-<nightly>`, cut from the combined `tkstang/custom-<nightly>` because its
footer button sits beside Home (`fork/features/home.md`) and its panel draws in Space windows
(`fork/features/space-window.md`). Edits in upstream files are marked `custom: … (tkstang/voice)`.
A realtime spoken conversation about T3's threads, ported from Switchboard's voice (revision
782442c): the waveform beside Home in the sidebar footer, or ⌘⇧Space, starts it; a floating panel
bottom-right shows its state, captions, cost and read-backs.

> **Before changing anything here:** if a change would reverse or weaken a decision below,
> stop and ask Thomas. When they agree, record the new decision where Thomas says fork decisions
> live and update this page in the same change. The design, reviewed against code, is
> `voice-in-t3-fork.html` (2026-12-18); the decisions are r87 of the `switchboard` Meta.

Stored in this browser only, under `t3code:custom:voice-mode:v1`: the key endpoint URL, the voice
token and the skills voice may launch. Captions, tool results and audio stay in memory; the last
session's transcript stays in the panel until it is closed or the next session starts.

## Status

| Step | Scope                                                                                                                    | State                                              |
| ---- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| 0    | Settings, key fetch, the Realtime socket, two-way audio, the panel                                                       | built                                              |
| 1    | Read tools (`get_attention`, `find_threads`, `get_thread_status`, `get_activity`, `focus_thread`) and single-thread mode | built                                              |
| 2    | `propose_action` and `cancel_last_action` with the ported gate and the 2 s undo delay; skill runs as launches            | built; Codex review round 1 fixed, round 2 pending |
| 3    | Reading a launched skill's result when its thread finishes                                                               | next                                               |

## Base and upgrade

Rebase onto each nightly's combined branch, after Home and Space windows. Upstream files this
branch edits, where a nightly can conflict:

- `apps/web/src/components/sidebar/SidebarChrome.tsx`: `<VoiceModeSidebarItem />` after Home's
  item, and `<VoiceModeShortcut />` after `<HomeShortcut />`.
- `apps/web/src/routes/__root.tsx`: `<VoiceModePanel />` after `<SpaceWindowHost />`.
- `apps/web/src/components/SpaceWindowHost.tsx`: `<VoiceModePanel />` in each window.
- `apps/web/src/speech/pcmResampler.ts`: a target rate (default 16 kHz), with the low-pass cutoff
  at 0.45 of it, which is upstream's 7.2 kHz at 16 kHz.
- `apps/web/src/speech/requestMicrophone.ts`: optional processing constraints.
- `apps/web/src/components/chat/ChatComposer.tsx`: `<VoiceModeThreadButton />` after the dictation
  controls, on a server thread.
- Settings: `settingsSearch.ts` and `SettingsSidebarNav.tsx` list `/settings/voice-mode` under
  Custom T3; `routes/_chat.settings.voice-mode.tsx` is the route.

Upgrade checks:

- On a thread, the waveform between the composer's mic and send starts a session about that
  thread: the panel says "About <title>", and only that thread's reads are offered.
- "What's waiting on me?" lists the threads Home's Waiting for you lists; a thread named alone
  opens in the main pane. Reading a thread by voice doesn't mark it read.

- The waveform sits right of Home. Clicking it, or ⌘⇧Space anywhere including Settings and a
  Space window, opens the panel at "Connecting…"; again ends it.
- With no endpoint or token, the panel says "Voice mode isn't set up" with a link to
  Settings › Voice mode. The token field never shows a saved token.
- With the endpoint and token set, on the MacBook: the microphone prompt appears the first time,
  then "Listening"; speech gets a spoken answer, captions for both sides, a running clock and
  cost. Speaking over the reply stops it. Mute stops sending audio. Esc or End ends the session
  and the transcript stays, with Copy and Start again.

## Behavior

| Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Why                                                                                                                                         | Decision                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Each session asks `POST <endpoint>/voice/session-key` (`Authorization: Bearer <voice token>`) for a 60-second key. The page never holds the long-lived OpenAI key.                                                                                                                                                                                                                                                                                                                                                                                                      | The page must not hold a billing key; the voice token can only mint keys, up to a daily limit the owner keeps.                              | Thomas, 2026-12-18 (V1-A)                           |
| The page opens `wss://api.openai.com/v1/realtime?model=…` with subprotocols `realtime` and `openai-insecure-api-key.<key>`, and sends and plays raw PCM16 at 24 kHz itself.                                                                                                                                                                                                                                                                                                                                                                                             | The confirmation gate's timing evidence (when the read-back finished playing, when speech started) is exactly what Switchboard's core used. | Thomas, 2026-12-18 (V2-A)                           |
| The microphone is T3's chosen microphone (as dictation uses), asked for with echo cancellation, noise suppression and auto gain. Capture resamples with T3's resampler at 24 kHz; playback uses Switchboard's worklet.                                                                                                                                                                                                                                                                                                                                                  | Reuse T3's capture; the playback worklet produces the "finished playing" report the gate arms on.                                           | Thomas, 2026-12-18 (V2-A)                           |
| The waveform beside Home and ⌘⇧Space start and end it; the panel floats bottom-right on every page and in each Space window.                                                                                                                                                                                                                                                                                                                                                                                                                                            | Voice is most useful while in a thread.                                                                                                     | Thomas, 2026-12-18 (V6-A)                           |
| Esc cancels an open read-back, and otherwise ends the session. It never undoes. While a session runs, Esc is voice's ahead of upstream's Esc for `thread.stop`; an open dialog, menu or list keeps it.                                                                                                                                                                                                                                                                                                                                                                  | Carried over from Switchboard (V3-A). Taking Esc only while voice runs leaves stopping a turn by Esc as it is otherwise.                    | Thomas, 2026-12-18 (V3-A); precedence an agent call |
| A session ends after 2 minutes idle or 30 minutes in all; one runs at a time. The panel shows the running cost.                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Carried over from Switchboard.                                                                                                              | Thomas, 2026-12-18                                  |
| The transcript stays after End, with Copy, until the panel is closed or the next session starts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Switchboard lost it on End (2026-11-02 feedback).                                                                                           | Thomas, 2026-12-18                                  |
| The voice token is written only to the fork's storage key, never logged or shown after entry. Its module reads storage itself: the shared helpers log decode failures.                                                                                                                                                                                                                                                                                                                                                                                                  | A leaked token spends on Thomas's bill until revoked.                                                                                       | Thomas, 2026-12-18                                  |
| Voice reads the page's thread shells across every connected environment, classified by Home's Waiting for you rules; a thread's detail is one `getThreadProjection` read (no subscription, no visit, so it isn't marked read); message text comes from T3's search on each connected environment.                                                                                                                                                                                                                                                                       | The page already holds every Mac's threads.                                                                                                 | Thomas, 2026-12-18 (V5-A)                           |
| The coverage sentence names connected environments voice couldn't reach, leaving out ones T3 marks as normally offline. Orca and super.engineering are named only when asked about, from the instructions, not in every answer.                                                                                                                                                                                                                                                                                                                                         | Naming them in every answer would be noise.                                                                                                 | agent call, 2026-12-18                              |
| A single-thread session (the composer's waveform) offers only that thread's reads, with the thread as t1. From a full session, `focus_thread` narrows it to one thread ("let's talk about X"), and status reads default to it.                                                                                                                                                                                                                                                                                                                                          | Decision V7.                                                                                                                                | Thomas, 2026-12-18 (V7)                             |
| A thread voice names alone opens in the main window's pane (a single-thread session never navigates).                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Design V6-A.                                                                                                                                | Thomas, 2026-12-18 (V6-A)                           |
| On a thread showing its side panel (thread details), the panel docks under it at its width; otherwise it floats bottom-right, 9 rem up, clear of the composer's send, mic and voice buttons. It follows the side panel opening, closing and resizing while it is shown.                                                                                                                                                                                                                                                                                                 | Thomas asked for it under the side panel; at the bottom edge it covered the composer.                                                       | Thomas, 2026-12-18                                  |
| A confirmed answer, reply, steer or launch waits 2 s in the page; the panel's Undo cancels it. Voice undo (`cancel_last_action`) reaches only the session's own last act, and only when Thomas's latest turn asks to undo; the model's call alone never undoes. A reversal whose outcome is unknown is never offered again; a cancelled act is never sent. Settle, unsettle, snooze and the read state are sent at once and undone with the opposite command; unsnooze can't be undone. Acts outlive the session: one in its delay still sends after End unless undone. | Decision V3.                                                                                                                                | Thomas, 2026-12-18 (V3-A)                           |
| Confirmed acts go through T3's own commands (`respondToUserInput`, `startTurn` queued or steered, `settle`, `snooze`, `visit`, `markUnread`, launch via `startTurn` with `createThread`), after the page's scope check. When the outcome is unknown (a lost connection, or T3 never confirmed the message) voice says so and never sends it again.                                                                                                                                                                                                                      | Decision V3; the gate's notes say "unknown" rather than "nothing was sent".                                                                 | Thomas, 2026-12-18 (V3-A)                           |
| An answer is re-read at confirmation and again just before it is sent: the same request with the same questions and choices must still be pending. With several questions the read-back names each by number and header, in question order. Options are named by number or label and send the option's value; free text is read back in full.                                                                                                                                                                                                                           | Decision V3.                                                                                                                                | Thomas, 2026-12-18 (V3-A)                           |
| Launches and skill runs go to a machine and project named aloud, with the model and mode a new thread there starts with, and read back the full prompt. Skill runs are limited to Settings › Voice mode's allowlist, and no launch prompt or skill argument may name a skill (`$name` or `/name`). The read-back names the provider too.                                                                                                                                                                                                                                | Decision V4.                                                                                                                                | Thomas, 2026-12-18 (V4-A)                           |
| A thread whose title another thread on the same machine shares is read back with its project; one still ambiguous is refused. A single-thread session acts only on its thread: answer, reply, steer (joining the running turn), settle and snooze. A full session doesn't steer.                                                                                                                                                                                                                                                                                        | Decision V7.                                                                                                                                | Thomas, 2026-12-18 (V7)                             |
| The microphone opens before the key is fetched, so a refused microphone costs no key.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Keys count toward the daily limit.                                                                                                          | agent call, 2026-12-18                              |

## How it works

- `components/voiceMode/session.logic.ts` is Switchboard's session state machine, unchanged in
  behavior except for where the key comes from: turn tracking, tool continuations, barge-in with
  truncation at what played, idle and total limits, spend. `realtime.logic.ts` holds the
  protocol, `realtimeSocket.ts` the browser socket. The `VoiceGate` interface is the confirmation
  gate's seam; step 2 ports `gate.ts` onto it.
- `voiceModeController.ts` owns the page's one session: it opens the audio
  (`voiceModeAudio.ts`, the two worklets) as the session's microphone step, routes frames, played
  reports and reply audio, and keeps what the panel shows.
- `gate.logic.ts` is the safety boundary, ported unchanged in behavior; it needs a cross-model
  review before any change ships:
  - **Reading.** The first response to speak after `propose_action` is the read-back. Its output
    transcript must match the page-written text (normalized by `readback.logic.ts`), and it must
    complete with its audio played out on the page. A mismatch or an interruption voids the
    proposal and the model is told to propose again; a second failure in a row ends the attempt.
  - **Armed.** The first input turn whose speech starts at least 300 ms after the playback drained
    is bound to the proposal; earlier speech never confirms, and an early turn that is neither a
    yes nor echo of the read-back refuses it. Speech onset is dated by the page's audio clock, so
    a busy main thread can only make it look earlier. Its transcription confirms only as one
    of the affirmative phrases, whole, and not as echo of the read-back. Any other turn, Esc,
    Cancel or 30 s without a turn refuses it, as does assistant audio before the turn.
  - **Confirmed.** An answer's question is read again (a changed one voids it), then the exact
    request goes to the page's acts, which hold it for the undo delay.
- `proposals.logic.ts` builds the request (`intents.logic.ts`) and writes the read-back;
  `acts.logic.ts` holds and undoes confirmed acts; `voiceModeSender.ts` sends them with T3's
  commands; `voiceModeLaunch.ts` resolves a launch's machine, project, model and mode.
- Pure ports keep Switchboard's tests: `pcm`, `spend`, `redact` and the session (gate cases follow
  with the gate). Timing tests that read the wall clock were dropped (T3's lint forbids them).

## Ports
