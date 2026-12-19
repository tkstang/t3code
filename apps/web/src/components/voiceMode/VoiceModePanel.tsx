/* oxlint-disable t3code/no-untranslated-copy -- personal English-only customization */
// Custom (tkstang/voice): the floating voice panel, on every page and Space window. See
// fork/features/voice.md.
import { Link } from "@tanstack/react-router";
import { CopyIcon, MicIcon, MicOffIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import type { ActView } from "./acts.logic";
import type { VoiceStateView, VoiceUnavailableCode } from "./session.logic";
import { useVoiceMode, voiceActive, voiceMode } from "./voiceModeController";
import { useVoiceModeDock } from "./useVoiceModeDock";

const LABELS: Record<VoiceStateView["state"], string> = {
  idle: "Ended",
  connecting: "Connecting…",
  listening: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
  confirming: "Waiting for your yes",
  unavailable: "Voice unavailable",
};

const ACT_STATES: Record<ActView["state"], string> = {
  waiting: "waiting",
  sending: "sending…",
  sent: "sent",
  cancelled: "undone, never sent",
  refused: "not sent",
  unknown: "unknown whether T3 got it; check T3",
  undone: "undone",
  "undo-unknown": "undo sent; unknown whether T3 got it, check T3",
};

const SETTINGS_HINT = "Check Settings › Voice mode.";
const UNAVAILABLE: Record<VoiceUnavailableCode, { title: string; body: string; settings?: true }> =
  {
    "voice-not-configured": {
      title: "Voice mode isn't set up",
      body: "Add the key endpoint and the voice token in Settings › Voice mode.",
      settings: true,
    },
    "voice-token-rejected": {
      title: "The voice token was refused",
      body: `The key endpoint didn't accept the saved token. ${SETTINGS_HINT}`,
      settings: true,
    },
    "voice-daily-limit": {
      title: "Today's voice limit is reached",
      body: "The key endpoint has issued today's sessions. Try again tomorrow.",
    },
    "voice-key-missing": {
      title: "No OpenAI key for voice",
      body: "The key endpoint has no OpenAI key to issue session keys from.",
    },
    "voice-key-unavailable": {
      title: "OpenAI didn't issue a key",
      body: "The key endpoint couldn't get a session key from OpenAI. Try again in a moment.",
    },
    "voice-endpoint-unreachable": {
      title: "Couldn't reach the key endpoint",
      body: `No answer from the voice key endpoint. ${SETTINGS_HINT}`,
      settings: true,
    },
    "voice-endpoint-refused": {
      title: "The key endpoint refused the request",
      body: `The endpoint answered but wouldn't issue a key. ${SETTINGS_HINT}`,
      settings: true,
    },
    "voice-socket-failed": {
      title: "Voice disconnected",
      body: "The connection to OpenAI failed or dropped.",
    },
    "microphone-denied": {
      title: "Microphone access is off",
      body: "Allow T3 Code in System Settings › Privacy & Security › Microphone, then try again.",
    },
  };

function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ticks the session clock once a second while a session runs
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function cost(usd: number | undefined): string | undefined {
  return usd === undefined ? undefined : `$${usd.toFixed(2)}`;
}

export function VoiceModePanel() {
  const { state, captions, level, audioFailed, open, endedAfterSeconds, about, acts } =
    useVoiceMode();
  const active = voiceActive(state);
  const now = useNow(active || acts.some((act) => act.state === "waiting"));
  const dock = useVoiceModeDock(useOwnerWindow(), open);
  if (!open) return null;

  const elapsed =
    state.startedAt === undefined
      ? endedAfterSeconds
      : Math.max(0, Math.floor((now - Date.parse(state.startedAt)) / 1000));
  const readBack = state.readBack;
  const seconds =
    readBack?.expiresAt === undefined
      ? undefined
      : Math.max(0, Math.ceil((Date.parse(readBack.expiresAt) - now) / 1000));
  const notice = audioFailed
    ? {
        title: "Couldn't open voice audio",
        body: "The microphone or playback didn't start. Check the microphone in Settings › Voice and try again.",
      }
    : state.code === undefined
      ? { title: "Couldn't start voice", body: "Voice didn't start." }
      : UNAVAILABLE[state.code];
  const meter = state.muted || state.state === "connecting" ? 0 : Math.min(1, level * 3);
  const dot =
    state.state === "confirming"
      ? "bg-warning"
      : state.state === "thinking" || state.state === "connecting"
        ? "bg-info"
        : active && !state.muted
          ? "bg-success"
          : "bg-muted-foreground/40";
  const meta = [elapsed === undefined ? undefined : clock(elapsed), cost(state.spentUsd)]
    .filter(Boolean)
    .join(" · ");
  const ended = state.state === "idle";
  const copyTranscript = () => {
    const text = captions
      .map((caption) => `${caption.role === "user" ? "You" : "Voice"}: ${caption.text}`)
      .join("\n");
    void navigator.clipboard?.writeText(text).catch(() => undefined);
  };

  return (
    <section
      aria-label="Voice session"
      data-voice-mode-panel=""
      data-docked={dock === null ? undefined : ""}
      // Under a thread's side panel when one shows; otherwise bottom-right, clear of the composer.
      style={dock ?? undefined}
      className="pointer-events-auto fixed right-4 bottom-36 z-50 flex max-h-[min(32rem,calc(100dvh-11rem))] w-[min(24rem,calc(100vw-2rem))] flex-col gap-2 rounded-xl border border-border bg-popover p-3 text-popover-foreground text-sm shadow-lg/5"
      onMouseDown={(event) => {
        // Buttons here keep the focus where it was, so typing carries on.
        if ((event.target as HTMLElement).closest("button")) event.preventDefault();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("size-2 shrink-0 rounded-full", dot)} aria-hidden="true" />
        <span className="font-medium" role="status">
          {state.muted && active ? "Muted" : LABELS[state.state]}
        </span>
        {active ? (
          <span
            className="inline-flex h-3.5 items-center gap-0.5"
            aria-label={meter === 0 ? "Microphone inactive" : "Audio level"}
          >
            {[0.4, 0.8, 1, 0.6, 0.3].map((weight) => (
              <i
                key={weight}
                className={cn(
                  "w-0.5 rounded-full",
                  state.state === "speaking" ? "bg-info" : "bg-success",
                )}
                style={{ height: `${Math.max(15, meter * weight * 100)}%` }}
              />
            ))}
          </span>
        ) : null}
        {meta ? <span className="text-muted-foreground text-xs tabular-nums">{meta}</span> : null}
        <span className="ml-auto flex items-center gap-1">
          {state.state === "unavailable" ? (
            <>
              <Button size="compact" variant="outline" onClick={voiceMode.restart}>
                Try again
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Close voice panel"
                onClick={voiceMode.dismiss}
              >
                <XIcon />
              </Button>
            </>
          ) : ended ? (
            <>
              {captions.length > 0 ? (
                <Button size="compact" variant="ghost" onClick={copyTranscript}>
                  <CopyIcon />
                  Copy
                </Button>
              ) : null}
              <Button size="compact" variant="outline" onClick={voiceMode.restart}>
                Start again
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Close voice panel"
                onClick={voiceMode.dismiss}
              >
                <XIcon />
              </Button>
            </>
          ) : (
            <>
              {state.state === "connecting" ? null : (
                <Button size="compact" variant="ghost" onClick={voiceMode.mute}>
                  {state.muted ? <MicOffIcon /> : <MicIcon />}
                  {state.muted ? "Unmute" : "Mute"}
                </Button>
              )}
              <Button size="compact" variant="outline" onClick={() => voiceMode.stop("button")}>
                {state.state === "connecting" ? "Cancel" : "End"}
                {readBack === undefined ? <Kbd>Esc</Kbd> : null}
              </Button>
            </>
          )}
        </span>
      </div>

      {about === undefined ? null : (
        <p className="truncate text-muted-foreground text-xs">
          About <span className="text-foreground">{about.title}</span>
        </p>
      )}

      {state.state === "connecting" ? (
        <p className="text-muted-foreground text-xs">
          Starting a voice session. The microphone opens first, then OpenAI.
        </p>
      ) : null}

      {state.state === "unavailable" ? (
        <div className="rounded-lg bg-muted/50 p-2">
          <p className="font-medium">{notice.title}</p>
          <p className="text-muted-foreground text-xs">
            {notice.body}{" "}
            {"settings" in notice && notice.settings ? (
              <Link to="/settings/voice-mode" className="underline">
                Open settings
              </Link>
            ) : null}
          </p>
        </div>
      ) : (
        <>
          {captions.length > 0 ? (
            // A reversed scroller keeps the newest caption in view as captions grow; the inner list
            // keeps reading order.
            <div className="-mx-1 flex min-h-0 flex-col-reverse overflow-y-auto px-1">
              <div className="flex flex-col gap-1.5" aria-label="Voice captions" aria-live="polite">
                {captions.map((caption) => (
                  <div key={caption.id} className="flex gap-2">
                    <span className="w-10 shrink-0 text-muted-foreground text-xs leading-5">
                      {caption.role === "user" ? "You" : "Voice"}
                    </span>
                    <span className={cn("min-w-0 break-words", !caption.final && "opacity-70")}>
                      {caption.text}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {state.lines?.map((line) => (
            <div key={line.id} className="text-muted-foreground text-xs">
              {line.running ? "…" : "✓"} {line.text}
            </div>
          ))}
          {active && state.muted ? (
            <p className="text-muted-foreground text-xs">
              Your microphone is off. Nothing you say is sent until you unmute.
            </p>
          ) : state.state === "speaking" && readBack === undefined ? (
            <p className="text-muted-foreground text-xs">Speak to interrupt.</p>
          ) : null}
          {acts.map((act) => (
            <div
              key={act.id}
              className="flex items-center gap-2 rounded-lg bg-muted/50 px-2 py-1 text-xs"
            >
              <span className="min-w-0 flex-1 truncate">
                {act.label} ·{" "}
                {act.state === "waiting" && act.sendsAt !== undefined
                  ? `sending in ${Math.max(0, Math.ceil((act.sendsAt - now) / 1000))} s`
                  : ACT_STATES[act.state]}
              </span>
              {act.undoable ? (
                <Button size="compact" variant="outline" onClick={() => void voiceMode.undo()}>
                  Undo
                </Button>
              ) : null}
            </div>
          ))}
          {readBack === undefined ? null : (
            <div className="rounded-lg border border-warning/40 bg-warning-surface p-2">
              <p className="text-muted-foreground text-xs">
                {readBack.action === "launch"
                  ? "New thread · nothing starts until you say yes"
                  : "Read-back · nothing is sent until you say yes"}
              </p>
              <p className="mt-1">{readBack.text}</p>
              {readBack.launch === undefined ? null : (
                <p className="mt-1 text-muted-foreground text-xs">
                  {readBack.launch.provider} · {readBack.launch.model} ·{" "}
                  {readBack.launch.runtimeMode}
                </p>
              )}
              <div className="mt-2 flex items-center gap-2">
                <Button size="compact" variant="outline" onClick={() => voiceMode.stop("escape")}>
                  Cancel <Kbd>Esc</Kbd>
                </Button>
                <span className="text-muted-foreground text-xs">
                  {seconds === undefined
                    ? "Reading back · confirmation not armed"
                    : `Say “yes” to confirm · ${seconds} s`}
                </span>
              </div>
            </div>
          )}
          {state.coverage === undefined ? null : (
            <div className="rounded-lg bg-muted/50 p-2 text-xs">
              <p className="font-medium">{state.coverage.title}</p>
              <p className="text-muted-foreground">{state.coverage.sentence}</p>
            </div>
          )}
          {ended && captions.length === 0 ? (
            <p className="text-muted-foreground text-xs">Nothing was said in this session.</p>
          ) : null}
        </>
      )}
    </section>
  );
}
