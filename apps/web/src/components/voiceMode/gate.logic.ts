// Custom (tkstang/voice): ported from Switchboard src/core/voice/gate.ts at 782442c. A safety
// boundary: changes here need a cross-model review. See fork/features/voice.md.
import { confirms, isEarlyEcho, saysReadBack } from "./readback.logic";
import { SERVER_VAD } from "./realtime.logic";

/**
 * The confirmation gate: a proposal is queued only after the model has spoken the page's read-back
 * exactly, it has played out, and Thomas's next turn (starting 300 ms to 30 s after) is a whole
 * affirmative phrase that isn't echo. The model has no confirm tool; fork/features/voice.md has the rules.
 */

export const CONFIRM_GUARD_MS = 300;
export const CONFIRM_TIMEOUT_MS = 30_000;
/** What the model says when a read-back fails twice in a row (§8). */
export const READ_BACK_FAILED = "I couldn't read that back exactly, so nothing was queued.";

export type GateVoid =
  /** The model's transcript differed from the read-back. */
  | "read-back-mismatch"
  /** Speech, a cancel or a truncation cut the read-back short. */
  | "read-back-interrupted"
  /** The assistant spoke again before Thomas's confirmation turn. */
  | "assistant-audio";

export type GateRefusal =
  | "not-confirmed"
  | "echo"
  | "expired"
  | "cancelled"
  | "transcription-failed"
  | "question-changed"
  | "speech-onset-unknown"
  /** Thomas spoke inside the guard, and it wasn't echo of the read-back. */
  | "spoke-too-soon"
  /** A second turn began before the bound turn was transcribed. */
  | "second-turn"
  /** A yes waited for an earlier turn's transcript that never came. */
  | "early-turn-unheard";

/** A proposal as the gate holds it: the exact request, and its page-written read-back. */
export interface GateProposal<R> {
  readonly action: string;
  /** Exactly what is submitted on confirmation. */
  readonly request: R;
  /** The page-written read-back, ending with the closing question. */
  readonly readBack: string;
  /** What must still hold when Thomas confirms (an answer's question unchanged). */
  readonly stillValid?: () => Promise<boolean>;
  /** Display only: the thread the act is on (`environmentId:threadId`). */
  readonly selectedKey?: string;
  /** Display only: a launch's provider, model and mode, bounded and redacted. */
  readonly launch?: {
    readonly provider: string;
    readonly model: string;
    readonly runtimeMode: string;
  };
}

/** What confirmation submits through: the session's acts. */
export interface GateSubmitter<R> {
  submitConfirmed(request: R): Promise<
    | { readonly ok: true; readonly kind: string }
    /** Sent, but whether T3 received it is unknown: it is never sent again. */
    | { readonly ok: "unknown"; readonly kind: string }
    | { readonly ok: false; readonly code: string }
  >;
}

export interface GateListener {
  /** A note for the model (sent as a system message, then a response). */
  note(text: string): void;
  /** The gate's phase changed (the session re-derives its state). */
  changed(): void;
}

interface Open<R> {
  readonly id: string;
  readonly proposal: GateProposal<R>;
  /** The read-back response, once it starts. */
  response?: string;
  /** Its transcript matched the read-back. */
  matched: boolean;
  /** Armed: when the read-back played out. */
  drainedAt?: number;
  /** The input turn bound to the proposal. */
  turn?: string;
  /** The bound turn said yes while an early turn was still untranscribed: held until it is. */
  heldYes?: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/** How long a yes waits for an earlier turn's transcript before it is refused. */
export const EARLY_TURN_WAIT_MS = 5_000;

export interface GateOptions {
  readonly now?: () => number;
  /** Server VAD reports speech this much before it began (its prefix padding). */
  readonly onsetPaddingMs?: number;
  readonly guardMs?: number;
  readonly timeoutMs?: number;
}

export class ReadBackGate<R> {
  readonly #submitter: GateSubmitter<R>;
  readonly #now: () => number;
  readonly #guardMs: number;
  readonly #timeoutMs: number;
  readonly #onsetPaddingMs: number;
  #listener: GateListener | undefined;
  #open: Open<R> | undefined;
  #sequence = 0;
  #inputTurn: string | undefined;
  #handledTurn: string | undefined;
  /** Read-back failures in a row. */
  #failures = 0;
  /** Turns that started inside the guard: their transcription never counts. */
  /** Turns that started inside the guard, by the proposal they were heard during. */
  readonly #ignored = new Map<string, string>();
  /** The confirmed submit still under way. */
  #submitting: Promise<void> | undefined;

  constructor(submitter: GateSubmitter<R>, options: GateOptions = {}) {
    this.#submitter = submitter;
    this.#now = options.now ?? Date.now;
    this.#guardMs = options.guardMs ?? CONFIRM_GUARD_MS;
    this.#timeoutMs = options.timeoutMs ?? CONFIRM_TIMEOUT_MS;
    this.#onsetPaddingMs = options.onsetPaddingMs ?? SERVER_VAD.prefix_padding_ms;
  }

  attach(listener: GateListener): void {
    this.#listener = listener;
  }

  /** A proposal is open: its read-back is being spoken or awaits Thomas. */
  open(): boolean {
    return this.#open !== undefined;
  }

  /** Undo cannot reinterpret the proposal's own input or race its async submission. */
  undoRefusal(): "read-back-open" | "confirmation-pending" | "proposal-turn" | undefined {
    if (this.#open !== undefined) return "read-back-open";
    if (this.#submitting !== undefined) return "confirmation-pending";
    return this.#inputTurn !== undefined && this.#inputTurn === this.#handledTurn
      ? "proposal-turn"
      : undefined;
  }

  /** How many proposals have opened: an undo waiting for words checks none opened meanwhile. */
  proposalCount(): number {
    return this.#sequence;
  }

  /** Armed: waiting for Thomas's yes (the session's `confirming` state). */
  confirming(): boolean {
    return this.#open?.drainedAt !== undefined;
  }

  /** Display only: the core-written text and the gate's actual expiry. */
  presentation():
    | {
        readonly text: string;
        readonly action: string;
        readonly expiresAt?: string;
        readonly selectedKey?: string;
        readonly launch?: {
          readonly provider: string;
          readonly model: string;
          readonly runtimeMode: string;
        };
      }
    | undefined {
    const open = this.#open;
    return open === undefined
      ? undefined
      : {
          text: open.proposal.readBack,
          ...(open.proposal.launch === undefined ? {} : { launch: open.proposal.launch }),
          ...(open.proposal.selectedKey === undefined
            ? {}
            : { selectedKey: open.proposal.selectedKey }),
          action: open.proposal.action,
          ...(open.drainedAt === undefined
            ? {}
            : {
                expiresAt: new Date(open.drainedAt + this.#timeoutMs).toISOString(),
              }),
        };
  }

  /** The read-back response, while one is being spoken. */
  readBackResponse(): string | undefined {
    const open = this.#open;
    return open?.drainedAt === undefined ? open?.response : undefined;
  }

  /** A confirmed submit still in progress (tests and shutdown wait on it). */
  settled(): Promise<void> {
    return this.#submitting ?? Promise.resolve();
  }

  /**
   * `propose_action` answered: open only if no proposal or confirmation is pending.
   * This check is here, after the host's asynchronous build, so concurrent
   * proposals cannot replace the original or adopt its response.
   */
  propose(proposal: GateProposal<R>):
    | {
        readonly proposal: string;
        readonly readBack: string;
      }
    | { readonly error: "proposal-open" | "confirmation-pending" } {
    if (this.#open !== undefined) {
      return { error: "proposal-open" };
    }
    if (this.#submitting !== undefined) {
      return { error: "confirmation-pending" };
    }
    this.#sequence += 1;
    const id = `p${this.#sequence}`;
    this.#open = { id, proposal, matched: false };
    this.#listener?.changed();
    return { proposal: id, readBack: proposal.readBack };
  }

  /** A response began to speak; the first one after a proposal is its read-back. */
  responseStarted(responseId: string): void {
    const open = this.#open;
    if (open?.drainedAt !== undefined && open.turn === undefined) {
      this.#void("assistant-audio");
      return;
    }
    if (open !== undefined && open.response === undefined) {
      open.response = responseId;
    }
  }

  /** The output transcript of one audio item of a response. */
  transcript(responseId: string, text: string): void {
    const open = this.#open;
    if (open === undefined || open.response !== responseId || open.drainedAt !== undefined) {
      return;
    }
    if (open.matched || !saysReadBack(text, open.proposal.readBack)) {
      // A second item, or different words: not the read-back as written.
      this.#void("read-back-mismatch");
      return;
    }
    open.matched = true;
  }

  /**
   * The read-back response ended (`completed` or not) with its audio all
   * played out (or flushed, when `played` is false).
   */
  readBackDone(responseId: string, completed: boolean, played: boolean): void {
    const open = this.#open;
    if (open === undefined || open.response !== responseId || open.drainedAt !== undefined) {
      return;
    }
    if (!completed || !played) {
      this.#void("read-back-interrupted");
      return;
    }
    if (!open.matched) {
      this.#void("read-back-mismatch");
      return;
    }
    this.#failures = 0;
    open.drainedAt = this.#now();
    open.timer = setTimeout(() => {
      if (this.#open === open && open.turn === undefined) {
        this.#refuse("expired");
      }
    }, this.#timeoutMs);
    this.#listener?.changed();
  }

  /** Thomas started speaking (server VAD). */
  /**
   * `startedAt` can only read early (the guard uses it); `latestStartedAt` can only read late (the
   * deadline uses it, when the page has one).
   */
  speechStarted(itemId: string, startedAt?: number, latestStartedAt?: number): void {
    this.#inputTurn = itemId;
    const open = this.#open;
    if (open === undefined) {
      return;
    }
    if (open.drainedAt === undefined) {
      // Speech over (or before) the read-back: it wasn't heard in full.
      this.#handledTurn = itemId;
      this.#void("read-back-interrupted");
      return;
    }
    if (open.turn !== undefined) {
      // Another turn before the bound one is transcribed: Thomas may be taking it back.
      if (itemId !== open.turn) {
        this.#refuse("second-turn");
        // The turn that took it back is spent: it can't also authorize an undo.
        this.#handledTurn = itemId;
      }
      return;
    }
    if (startedAt === undefined || !Number.isFinite(startedAt)) {
      this.#refuse("speech-onset-unknown");
      return;
    }
    // The deadline holds by the onset too, not only the timer, which a busy page can delay. The
    // reported onset includes VAD's prefix padding, so the speech itself began up to that later.
    if ((latestStartedAt ?? startedAt) + this.#onsetPaddingMs > open.drainedAt + this.#timeoutMs) {
      this.#refuse("expired");
      return;
    }
    if (startedAt < open.drainedAt + this.#guardMs) {
      // Too soon after the read-back to be a reply to it: never confirms, and refuses unless its
      // words turn out to be echo of the read-back.
      this.#ignored.set(itemId, open.id);
      return;
    }
    open.turn = itemId;
    clearTimeout(open.timer);
  }

  /** An input turn's completed transcription. */
  transcription(itemId: string, text: string): void {
    const heardDuring = this.#ignored.get(itemId);
    if (heardDuring !== undefined) {
      this.#ignored.delete(itemId);
      // An early turn never confirms. Unless it is echo of the read-back it refuses the proposal it
      // was heard during, even when a later turn has bound since: the first reply decides.
      const armed = this.#open;
      if (armed === undefined || armed.id !== heardDuring) return;
      // Only words proven to be echo let it pass: blank words could have been a "no".
      if (!isEarlyEcho(text, armed.proposal.readBack)) {
        this.#refuse("spoke-too-soon");
        return;
      }
      if (armed.heldYes === true && !this.#earlyTurnsPending(armed)) this.#accept(armed);
      return;
    }
    const open = this.#open;
    if (open === undefined || open.turn !== itemId) {
      return;
    }
    if (!confirms(text, open.proposal.readBack)) {
      this.#refuse(text.trim() !== "" && confirmsWithoutEcho(text) ? "echo" : "not-confirmed");
      return;
    }
    if (this.#earlyTurnsPending(open)) {
      // An earlier turn may yet turn out to be a "no": the yes waits for its words.
      open.heldYes = true;
      open.timer = setTimeout(() => {
        if (this.#open === open) this.#refuse("early-turn-unheard");
      }, EARLY_TURN_WAIT_MS);
      return;
    }
    this.#accept(open);
  }

  /** Whether a turn heard inside the guard of this proposal is still untranscribed. */
  #earlyTurnsPending(open: Open<R>): boolean {
    return [...this.#ignored.values()].includes(open.id);
  }

  /** The bound turn confirmed, and nothing earlier refuses: submit. */
  #accept(open: Open<R>): void {
    const itemId = open.turn;
    this.#open = undefined;
    this.#handledTurn = itemId;
    clearTimeout(open.timer);
    // Install the guard before stillValid, submitter or listener code runs.
    this.#submitting = Promise.resolve()
      .then(() => this.#confirm(open))
      .finally(() => {
        this.#submitting = undefined;
      });
    this.#listener?.changed();
  }

  /** The bound turn's transcription failed: nothing was heard as a yes. */
  transcriptionFailed(itemId: string): void {
    const heardDuring = this.#ignored.get(itemId);
    this.#ignored.delete(itemId);
    // An early turn whose words are unknown may have been a "no": it refuses its proposal.
    if (
      this.#open?.turn === itemId ||
      (heardDuring !== undefined && this.#open?.id === heardDuring)
    ) {
      this.#refuse("transcription-failed");
    }
  }

  /** Esc, or the read-back card's Cancel: the open proposal is refused. */
  cancel(): boolean {
    if (this.#open === undefined) {
      return false;
    }
    this.#refuse("cancelled");
    return true;
  }

  /** The session ended: drop everything, say nothing. */
  end(): void {
    this.#close();
    this.#ignored.clear();
    this.#inputTurn = undefined;
    this.#handledTurn = undefined;
  }

  async #confirm(open: Open<R>): Promise<void> {
    const { proposal } = open;
    if (proposal.stillValid !== undefined && !(await proposal.stillValid())) {
      this.#note(
        `Not queued: question-changed. Tell Thomas the question changed in T3, so nothing was queued.`,
      );
      return;
    }
    const result = await this.#submitter.submitConfirmed(proposal.request);
    this.#note(
      result.ok === true
        ? `Confirmed by Thomas: ${result.kind}. Tell him briefly; he can say undo.`
        : result.ok === "unknown"
          ? `Confirmed by Thomas, but it's unknown whether T3 received it: ${result.kind}. Tell him to check in T3; it won't be sent again.`
          : `Confirmed, but it wasn't sent: ${result.code}. Tell Thomas nothing was sent.`,
    );
  }

  #void(reason: GateVoid): void {
    this.#close();
    this.#failures += 1;
    if (this.#failures >= 2) {
      this.#failures = 0;
      this.#note(`Read-back failed again (${reason}). Say exactly: "${READ_BACK_FAILED}"`);
    } else {
      this.#note(
        `Read-back void (${reason}); nothing was queued. Call propose_action again and speak its readBack exactly, then stop.`,
      );
    }
    this.#listener?.changed();
  }

  #refuse(reason: GateRefusal): void {
    this.#handledTurn = this.#open?.turn ?? this.#inputTurn;
    this.#close();
    this.#failures = 0;
    this.#note(`Not confirmed (${reason}); nothing was queued.`);
    this.#listener?.changed();
  }

  #close(): void {
    clearTimeout(this.#open?.timer);
    this.#open = undefined;
  }

  #note(text: string): void {
    this.#listener?.note(text);
  }
}

/** An affirmative phrase that only failed as echo (for the closed code). */
function confirmsWithoutEcho(text: string): boolean {
  return confirms(text, "");
}
