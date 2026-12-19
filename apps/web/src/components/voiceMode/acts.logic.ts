// Custom (tkstang/voice): confirmed acts, the undo delay and undo (decision V3). See
// fork/features/voice.md.
import type { GateSubmitter } from "./gate.logic";
import type { VoiceActRequest } from "./intents.logic";

/** Answer, reply, steer and launch wait this long in the page; undo cancels them. */
export const UNDO_DELAY_MS = 2_000;
const HELD: ReadonlySet<VoiceActRequest["kind"]> = new Set(["answer", "reply", "steer", "launch"]);
/** A sent state act is undone with the opposite command; unsnooze has none (the time is gone). */
const OPPOSITE: Partial<Record<VoiceActRequest["kind"], VoiceActRequest["kind"]>> = {
  settle: "unsettle",
  unsettle: "settle",
  snooze: "unsnooze",
  "mark-read": "mark-unread",
  "mark-unread": "mark-read",
};
const KEPT = 3;

export type SendResult =
  /** A launch names the thread it created (or may have, when unknown). */
  | { readonly outcome: "sent"; readonly threadId?: string }
  | { readonly outcome: "refused"; readonly code: string }
  /** It may have reached T3: never send it again. */
  | { readonly outcome: "unknown"; readonly threadId?: string };

export interface ActSender {
  /** Why this environment won't take the act now, if it won't. */
  refusal(request: VoiceActRequest): string | undefined;
  send(request: VoiceActRequest): Promise<SendResult>;
}

export type ActState =
  | "waiting"
  | "sending"
  | "sent"
  | "cancelled"
  | "refused"
  | "unknown"
  | "undone"
  /** Its reversal was sent, but whether T3 received it is unknown. */
  | "undo-unknown";

export interface ActView {
  readonly id: number;
  /** "Answer to Retry webhook deliveries": the act and its thread, for the panel. */
  readonly label: string;
  readonly state: ActState;
  /** While waiting: when it sends (epoch ms). */
  readonly sendsAt?: number;
  readonly undoable: boolean;
}

export type UndoResult =
  | { readonly undone: string; readonly sent: boolean }
  | {
      readonly error:
        | "nothing-to-undo"
        | "already-sending"
        | "already-sent"
        | "cannot-undo"
        | "undo-refused"
        | "undo-unknown";
    };

interface Act {
  readonly id: number;
  /** The session that confirmed it; voice undo reaches only its own session's acts. */
  readonly owner: object | undefined;
  readonly request: VoiceActRequest;
  readonly label: string;
  state: ActState;
  sendsAt?: number;
  timer?: ReturnType<typeof setTimeout>;
}

export interface ActsOptions {
  /** A system note to the model, when a session is live. */
  readonly note: (text: string) => void;
  readonly changed: () => void;
  /** A skill run left the page (sent, or maybe): its session can watch the thread finish. */
  readonly skillLaunched?: (
    launch: { readonly environmentId: string; readonly threadId: string; readonly skill: string },
    owner: object | undefined,
  ) => void;
  readonly now?: () => number;
  readonly delayMs?: number;
}

/**
 * The page's acts. They outlive a session: an act in its undo window still sends after End unless
 * undone, and the panel's Undo works on the kept transcript. Nothing is ever sent twice.
 */
export class VoiceActs implements GateSubmitter<VoiceActRequest> {
  readonly #sender: ActSender;
  readonly #options: ActsOptions;
  readonly #label: (request: VoiceActRequest) => string;
  #acts: Act[] = [];
  #sequence = 0;

  constructor(
    sender: ActSender,
    label: (request: VoiceActRequest) => string,
    options: ActsOptions,
  ) {
    this.#sender = sender;
    this.#label = label;
    this.#options = options;
  }

  views(): readonly ActView[] {
    const last = this.#acts.at(-1);
    return this.#acts.map((act) => ({
      id: act.id,
      label: act.label,
      state: act.state,
      ...(act.sendsAt === undefined || act.state !== "waiting" ? {} : { sendsAt: act.sendsAt }),
      undoable: act === last && undoable(act),
    }));
  }

  /** A submitter for one session's gate: its acts are the ones its voice undo can reach. */
  forSession(owner: object): GateSubmitter<VoiceActRequest> {
    return { submitConfirmed: (request) => this.submitConfirmed(request, owner) };
  }

  async submitConfirmed(request: VoiceActRequest, owner?: object) {
    const refusal = this.#sender.refusal(request);
    if (refusal !== undefined) return { ok: false as const, code: refusal };
    const act = this.#add(request, owner);
    if (HELD.has(request.kind)) {
      const delay = this.#options.delayMs ?? UNDO_DELAY_MS;
      act.state = "waiting";
      act.sendsAt = this.#now() + delay;
      act.timer = setTimeout(() => void this.#sendHeld(act), delay);
      this.#options.changed();
      return {
        ok: true as const,
        kind: `${request.kind}, sending in ${delay / 1000} seconds`,
      };
    }
    act.state = "sending";
    this.#options.changed();
    const result = await this.#send(act.request);
    act.state = result.outcome === "sent" ? "sent" : result.outcome;
    this.#options.changed();
    if (result.outcome === "refused") return { ok: false as const, code: result.code };
    return result.outcome === "sent"
      ? { ok: true as const, kind: `${request.kind}, done` }
      : { ok: "unknown" as const, kind: request.kind };
  }

  /**
   * The last act: cancelled in its undo window, or reversed by the opposite command. With an
   * owner (voice undo), only that session's last act; the panel's Undo passes none.
   */
  async undo(owner?: object): Promise<UndoResult> {
    const act = this.#acts.at(-1);
    if (act === undefined || (owner !== undefined && act.owner !== owner))
      return { error: "nothing-to-undo" };
    if (act.state === "waiting") {
      clearTimeout(act.timer);
      act.state = "cancelled";
      this.#options.changed();
      return { undone: act.request.kind, sent: false };
    }
    if (act.state === "sending") return { error: "already-sending" };
    if (act.state !== "sent") return { error: "nothing-to-undo" };
    if (HELD.has(act.request.kind)) return { error: "already-sent" };
    const opposite = OPPOSITE[act.request.kind];
    if (opposite === undefined || !("target" in act.request)) return { error: "cannot-undo" };
    const reverse = { kind: opposite, target: act.request.target } as VoiceActRequest;
    if (this.#sender.refusal(reverse) !== undefined) return { error: "undo-refused" };
    act.state = "sending";
    this.#options.changed();
    const result = await this.#send(reverse);
    // Only a confirmed reversal marks it undone. An unknown one may have reached T3, so it is
    // never offered again; a refused one leaves the act as sent.
    act.state =
      result.outcome === "sent" ? "undone" : result.outcome === "unknown" ? "undo-unknown" : "sent";
    this.#options.changed();
    if (result.outcome === "sent") return { undone: act.request.kind, sent: true };
    return { error: result.outcome === "refused" ? "undo-refused" : "undo-unknown" };
  }

  #add(request: VoiceActRequest, owner: object | undefined): Act {
    this.#sequence += 1;
    const act: Act = {
      id: this.#sequence,
      owner,
      request,
      label: this.#label(request),
      state: "sending",
    };
    this.#acts = [...this.#acts.slice(-(KEPT - 1)), act];
    return act;
  }

  async #sendHeld(act: Act): Promise<void> {
    if (act.state !== "waiting") return;
    act.state = "sending";
    this.#options.changed();
    const result = await this.#send(act.request);
    act.state = result.outcome === "sent" ? "sent" : result.outcome;
    this.#options.changed();
    const request = act.request;
    if (
      request.kind === "launch" &&
      request.skill !== undefined &&
      result.outcome !== "refused" &&
      result.threadId !== undefined
    ) {
      this.#options.skillLaunched?.(
        { environmentId: request.environmentId, threadId: result.threadId, skill: request.skill },
        act.owner,
      );
    }
    if (result.outcome === "refused") {
      this.#options.note(
        `Not sent: ${act.request.kind} was refused (${result.code}). Tell Thomas nothing was sent.`,
      );
    } else if (result.outcome === "unknown") {
      this.#options.note(
        `It's unknown whether T3 received the ${act.request.kind}. Tell Thomas to check in T3; it won't be sent again.`,
      );
    }
  }

  async #send(request: VoiceActRequest): Promise<SendResult> {
    try {
      return await this.#sender.send(request);
    } catch {
      // A throw after the request may have left the page is not a refusal.
      return { outcome: "unknown" };
    }
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }
}

function undoable(act: Act): boolean {
  return (
    act.state === "waiting" || (act.state === "sent" && OPPOSITE[act.request.kind] !== undefined)
  );
}
