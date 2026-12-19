// Custom (tkstang/voice): ported from Switchboard src/core/voice/gate.test.ts at 782442c.
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  CONFIRM_GUARD_MS,
  CONFIRM_TIMEOUT_MS,
  EARLY_TURN_WAIT_MS,
  READ_BACK_FAILED,
  ReadBackGate,
  type GateProposal,
} from "./gate.logic";

interface OperationRequest {
  readonly kind: string;
  readonly text?: string;
  readonly target: { readonly environmentId: string; readonly threadId: string };
}
type Proposal = GateProposal<OperationRequest>;

// The confirmation gate (voice design §8) on its own: a stub submitter, a
// manual clock and fake timers. Nothing reaches an owner or T3.

const SETTLE: OperationRequest = {
  kind: "settle",
  target: { environmentId: "env-mini", threadId: "thread-1" },
};
const PROPOSAL: Proposal = {
  action: "settle",
  request: SETTLE,
  readBack: "Settle Retry webhooks. Okay to proceed?",
};

function setup(proposal: Proposal = PROPOSAL) {
  let now = 1_000;
  const submitted: OperationRequest[] = [];
  const notes: string[] = [];
  const gate = new ReadBackGate<OperationRequest>(
    {
      submitConfirmed: (request) => {
        submitted.push(request);
        return Promise.resolve({ ok: true, kind: request.kind });
      },
    },
    { now: () => now },
  );
  gate.attach({ note: (text) => notes.push(text), changed: () => {} });
  const advance = async (ms: number) => {
    now += ms;
    await vi.advanceTimersByTimeAsync(ms);
  };
  /** Proposes, then the model speaks `said` in response r1, which plays out. */
  const readBack = (said = proposal.readBack) => {
    gate.propose(proposal);
    gate.responseStarted("r1");
    gate.transcript("r1", said);
    gate.readBackDone("r1", true, true);
  };
  /** One input turn starting `after` ms from now, transcribed as `text`. */
  const turn = async (id: string, after: number, text: string) => {
    await advance(after);
    gate.speechStarted(id, now);
    gate.transcription(id, text);
    await gate.settled();
  };
  return { gate, submitted, notes, advance, readBack, turn };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("ReadBackGate", () => {
  it("queues exactly the proposed request after a matching, played read-back and a spoken yes", async () => {
    const { gate, submitted, notes, readBack, turn } = setup();
    expect(gate.propose(PROPOSAL)).toEqual({
      proposal: "p1",
      readBack: PROPOSAL.readBack,
    });
    expect(gate.open()).toBe(true);
    expect(gate.confirming()).toBe(false);
    readBack("settle retry webhooks okay to proceed");
    expect(gate.confirming()).toBe(true);
    await turn("u1", CONFIRM_GUARD_MS, "Yes.");
    expect(submitted).toEqual([SETTLE]);
    expect(gate.open()).toBe(false);
    expect(notes.at(-1)).toContain("Confirmed by Thomas: settle");
  });

  it("queues nothing for an unconfirmed read-back that expires", async () => {
    const { gate, submitted, notes, readBack, advance } = setup();
    readBack();
    await advance(CONFIRM_TIMEOUT_MS - 1);
    expect(gate.confirming()).toBe(true);
    await advance(1);
    expect(gate.open()).toBe(false);
    expect(submitted).toEqual([]);
    expect(notes).toEqual(["Not confirmed (expired); nothing was queued."]);
  });

  it('refuses on any other first turn: a no, a question, "did you say yes"', async () => {
    for (const said of [
      "no",
      "what thread was that",
      "did you say yes",
      "I didn't say yes",
      "yes, but wait",
    ]) {
      const { gate, submitted, notes, readBack, turn } = setup();
      readBack();
      await turn("u1", 500, said);
      expect(gate.open()).toBe(false);
      expect(submitted).toEqual([]);
      expect(notes).toEqual(["Not confirmed (not-confirmed); nothing was queued."]);
      // A yes after the refusal doesn't revive it.
      await turn("u2", 500, "yes");
      expect(submitted).toEqual([]);
    }
  });

  it("never confirms with echo: a phrase whose words all appear in order in the read-back", async () => {
    const echoed: Proposal = {
      ...PROPOSAL,
      request: { kind: "reply", target: SETTLE.target, text: "Yes, ship it." },
      readBack: "Reply to Retry webhooks: 'Yes, ship it.' Okay to proceed?",
    };
    const { submitted, notes, readBack, turn } = setup(echoed);
    readBack();
    await turn("u1", 500, "yes");
    expect(submitted).toEqual([]);
    expect(notes).toEqual(["Not confirmed (echo); nothing was queued."]);

    const again = setup(echoed);
    again.readBack();
    await again.turn("u1", 500, "Yep.");
    expect(again.submitted).toEqual([echoed.request]);
  });

  it("never confirms with speech inside the guard: even an early yes refuses (fork rule)", async () => {
    const { gate, submitted, notes, readBack, turn } = setup();
    readBack();
    await turn("u1", CONFIRM_GUARD_MS - 1, "yes");
    expect(submitted).toEqual([]);
    expect(notes.at(-1)).toContain("spoke-too-soon");
    expect(gate.open()).toBe(false);
    await turn("u2", 2_000, "yes");
    expect(submitted).toEqual([]);
  });

  it("refuses when the early turn's transcript arrives after a later turn bound", async () => {
    const { gate, submitted, notes, readBack, advance } = setup();
    readBack();
    await advance(100);
    gate.speechStarted("early", 1_100);
    await advance(900);
    gate.speechStarted("late", 2_000);
    gate.transcription("early", "no wait");
    gate.transcription("late", "yes");
    await gate.settled();
    expect(submitted).toEqual([]);
    expect(notes.at(-1)).toContain("spoke-too-soon");
  });

  it("holds a yes transcribed before an early turn, then refuses if the early turn was a no", async () => {
    const { gate, submitted, notes, readBack, advance } = setup();
    readBack();
    await advance(100);
    gate.speechStarted("early", 1_100);
    await advance(900);
    gate.speechStarted("late", 2_000);
    gate.transcription("late", "yes");
    await gate.settled();
    expect(submitted).toEqual([]);
    gate.transcription("early", "no wait");
    await gate.settled();
    expect(submitted).toEqual([]);
    expect(notes.at(-1)).toContain("spoke-too-soon");
  });

  it("releases a held yes once the early turn proves to be echo, and refuses an unheard one", async () => {
    const echo = setup();
    echo.readBack();
    await echo.advance(100);
    echo.gate.speechStarted("early", 1_100);
    await echo.advance(900);
    echo.gate.speechStarted("late", 2_000);
    echo.gate.transcription("late", "yes");
    echo.gate.transcription("early", "okay to proceed");
    await echo.gate.settled();
    expect(echo.submitted).toEqual([SETTLE]);

    const unheard = setup();
    unheard.readBack();
    await unheard.advance(100);
    unheard.gate.speechStarted("early", 1_100);
    await unheard.advance(900);
    unheard.gate.speechStarted("late", 2_000);
    unheard.gate.transcription("late", "yes");
    await unheard.advance(EARLY_TURN_WAIT_MS);
    await unheard.gate.settled();
    expect(unheard.submitted).toEqual([]);
    expect(unheard.notes.at(-1)).toContain("early-turn-unheard");

    const failed = setup();
    failed.readBack();
    await failed.advance(100);
    failed.gate.speechStarted("early", 1_100);
    failed.gate.transcriptionFailed("early");
    expect(failed.gate.open()).toBe(false);
  });

  it("refuses a yes spoken past the deadline even when the expiry timer hasn't run", () => {
    const { gate, submitted, notes, readBack } = setup();
    readBack();
    // The page was busy: no time passed on the timers, but the onset is 31 s after the drain.
    gate.speechStarted("late", 1_000 + CONFIRM_TIMEOUT_MS + 1_000);
    gate.transcription("late", "yes");
    expect(submitted).toEqual([]);
    expect(notes.at(-1)).toContain("expired");
  });

  it("judges the deadline by the late onset when the page has one", () => {
    const { gate, submitted, notes, readBack } = setup();
    readBack();
    // Captured early (inside the window) but arrived late: the late reading decides the deadline.
    gate.speechStarted("late", 1_000 + CONFIRM_TIMEOUT_MS - 1_000, 1_000 + CONFIRM_TIMEOUT_MS + 50);
    gate.transcription("late", "yes");
    expect(submitted).toEqual([]);
    expect(notes.at(-1)).toContain("expired");
  });

  it("counts VAD's prefix padding against the deadline", () => {
    const { gate, submitted, notes, readBack } = setup();
    readBack();
    // Reported 200 ms before the deadline, so spoken up to 100 ms after it.
    gate.speechStarted("late", 1_000 + CONFIRM_TIMEOUT_MS - 200);
    gate.transcription("late", "yes");
    expect(submitted).toEqual([]);
    expect(notes.at(-1)).toContain("expired");
  });

  it("refuses a held yes when the early turn's transcript comes back blank", async () => {
    const { gate, submitted, notes, readBack, advance } = setup();
    readBack();
    await advance(100);
    gate.speechStarted("early", 1_100);
    await advance(900);
    gate.speechStarted("late", 2_000);
    gate.transcription("late", "yes");
    gate.transcription("early", "");
    await gate.settled();
    expect(submitted).toEqual([]);
    expect(notes.at(-1)).toContain("spoke-too-soon");
  });

  it("spends the second turn that refused a bound yes, so it can't authorize an undo", async () => {
    const { gate, readBack, advance } = setup();
    readBack();
    await advance(500);
    gate.speechStarted("yes", 1_500);
    gate.speechStarted("cancel", 1_900);
    expect(gate.undoRefusal()).toBe("proposal-turn");
  });

  it("refuses when a second turn starts before the bound turn is transcribed", async () => {
    const { gate, submitted, notes, readBack, advance } = setup();
    readBack();
    await advance(500);
    gate.speechStarted("yes", 1_500);
    gate.speechStarted("no", 1_900);
    gate.transcription("yes", "yes");
    await gate.settled();
    expect(submitted).toEqual([]);
    expect(notes.at(-1)).toContain("second-turn");
  });

  it("applies a late early-turn transcript only to the proposal it was heard during", async () => {
    const { gate, submitted, readBack, advance, turn } = setup();
    readBack();
    await advance(100);
    gate.speechStarted("early", 1_100);
    gate.cancel();
    readBack();
    gate.transcription("early", "no wait");
    expect(gate.open()).toBe(true);
    await turn("u2", 500, "yes");
    expect(submitted).toEqual([SETTLE]);
  });

  it("voids an interrupted, truncated or mismatched read-back, then ends the attempt on a second failure", async () => {
    const { gate, submitted, notes } = setup();
    // Speech over the read-back.
    gate.propose(PROPOSAL);
    gate.responseStarted("r1");
    gate.speechStarted("u1", 2_000);
    expect(gate.open()).toBe(false);
    expect(notes.at(-1)).toContain("read-back-interrupted");
    expect(notes.at(-1)).toContain("Call propose_action again");
    // Then a mismatch: the second failure in a row ends the attempt.
    gate.propose(PROPOSAL);
    gate.responseStarted("r2");
    gate.transcript("r2", "Settle Retry webhooks now. Okay to proceed?");
    expect(notes.at(-1)).toBe(
      `Read-back failed again (read-back-mismatch). Say exactly: "${READ_BACK_FAILED}"`,
    );
    // A cancelled or truncated response, and a response with no transcript.
    gate.propose(PROPOSAL);
    gate.responseStarted("r3");
    gate.transcript("r3", PROPOSAL.readBack);
    gate.readBackDone("r3", false, true);
    expect(notes.at(-1)).toContain("read-back-interrupted");
    gate.propose(PROPOSAL);
    gate.responseStarted("r4");
    gate.readBackDone("r4", true, true);
    expect(notes.at(-1)).toContain(READ_BACK_FAILED);
    // Two transcripts in one read-back response aren't the read-back as written.
    gate.propose(PROPOSAL);
    gate.responseStarted("r5");
    gate.transcript("r5", PROPOSAL.readBack);
    gate.transcript("r5", "Okay to proceed?");
    expect(gate.open()).toBe(false);
    expect(submitted).toEqual([]);
  });

  it("voids an armed proposal when the assistant speaks again, so its echoed yes never confirms", async () => {
    const { gate, submitted, notes, readBack, turn } = setup();
    readBack();
    // A later response saying yes is the model's, not Thomas's.
    gate.responseStarted("r2");
    gate.transcript("r2", "Yes.");
    expect(gate.open()).toBe(false);
    expect(notes.at(-1)).toContain("assistant-audio");
    await turn("echo", 500, "yes");
    expect(submitted).toEqual([]);
  });

  it("Esc refuses the open proposal", () => {
    const { gate, submitted, notes, readBack } = setup();
    readBack();
    expect(gate.cancel()).toBe(true);
    expect(gate.cancel()).toBe(false);
    expect(submitted).toEqual([]);
    expect(notes).toEqual(["Not confirmed (cancelled); nothing was queued."]);
  });

  it("refuses a turn whose transcription failed", async () => {
    const { gate, submitted, notes, readBack, advance } = setup();
    readBack();
    await advance(1_000);
    gate.speechStarted("u1", 2_000);
    gate.transcriptionFailed("u1");
    expect(gate.open()).toBe(false);
    expect(submitted).toEqual([]);
    expect(notes).toEqual(["Not confirmed (transcription-failed); nothing was queued."]);
  });

  it("refuses a non-echo turn inside the guard, so a later yes can't confirm", async () => {
    const { gate, submitted, notes, readBack, advance } = setup();
    readBack();
    await advance(100);
    gate.speechStarted("early", 1_100);
    gate.transcription("early", "no wait");
    expect(notes.at(-1)).toContain("spoke-too-soon");
    expect(gate.open()).toBe(false);
    await advance(1_000);
    gate.speechStarted("late", 2_100);
    gate.transcription("late", "yes");
    await gate.settled();
    expect(submitted).toEqual([]);
  });

  it("keeps the proposal open when the early turn is echo of the read-back", async () => {
    const { gate, readBack, advance } = setup();
    readBack();
    await advance(100);
    gate.speechStarted("echo", 1_100);
    gate.transcription("echo", "okay to proceed");
    expect(gate.open()).toBe(true);
  });

  it("says an act whose delivery is unknown wasn't refused, and never resubmits it", async () => {
    let now = 1_000;
    let calls = 0;
    const notes: string[] = [];
    const gate = new ReadBackGate<OperationRequest>(
      {
        submitConfirmed: async (request) => {
          calls += 1;
          return { ok: "unknown", kind: request.kind };
        },
      },
      { now: () => now },
    );
    gate.attach({ note: (text) => notes.push(text), changed: () => {} });
    gate.propose(PROPOSAL);
    gate.responseStarted("r1");
    gate.transcript("r1", PROPOSAL.readBack);
    gate.readBackDone("r1", true, true);
    now += 500;
    gate.speechStarted("u1", now);
    gate.transcription("u1", "yes");
    await gate.settled();
    expect(calls).toBe(1);
    expect(notes.at(-1)).toContain("unknown whether T3 received it");
    expect(notes.at(-1)).not.toContain("nothing was sent");
  });

  it("voids an answer whose question changed before confirmation", async () => {
    const changed: Proposal = {
      ...PROPOSAL,
      stillValid: () => Promise.resolve(false),
    };
    const { submitted, notes, readBack, turn } = setup(changed);
    readBack();
    await turn("u1", 500, "yes");
    expect(submitted).toEqual([]);
    expect(notes.at(-1)).toContain("question-changed");
  });

  it("refuses replacement proposals and keeps the original read-back bound", async () => {
    const { gate, submitted, turn } = setup();
    gate.propose(PROPOSAL);
    gate.responseStarted("original");
    const replacement = {
      ...PROPOSAL,
      request: { ...SETTLE, kind: "unsettle" as const },
    };
    expect(gate.propose(replacement)).toEqual({ error: "proposal-open" });
    expect(gate.readBackResponse()).toBe("original");
    gate.transcript("original", PROPOSAL.readBack);
    gate.readBackDone("original", true, true);
    await turn("u1", 500, "go ahead");
    expect(submitted).toEqual([SETTLE]);
  });

  it("refuses new proposals throughout confirmation revalidation and submission, then permits a later proposal and undo turn", async () => {
    const validity = Promise.withResolvers<boolean>();
    const validating = Promise.withResolvers<void>();
    const submission = Promise.withResolvers<void>();
    const submitting = Promise.withResolvers<void>();
    const submitted: OperationRequest[] = [];
    const gate = new ReadBackGate<OperationRequest>(
      {
        submitConfirmed: async (request) => {
          submitted.push(request);
          submitting.resolve();
          await submission.promise;
          return { ok: true, kind: request.kind };
        },
      },
      { now: () => 1_000 },
    );
    gate.propose({
      ...PROPOSAL,
      stillValid: () => {
        validating.resolve();
        return validity.promise;
      },
    });
    gate.responseStarted("readback");
    gate.transcript("readback", PROPOSAL.readBack);
    gate.readBackDone("readback", true, true);
    gate.speechStarted("confirm", 1_300);
    gate.transcription("confirm", "yes");

    // Refuse even before the confirmation's first asynchronous callback runs.
    expect(gate.propose(PROPOSAL)).toEqual({
      error: "confirmation-pending",
    });
    await validating.promise;
    expect(gate.propose(PROPOSAL)).toEqual({
      error: "confirmation-pending",
    });
    expect(submitted).toEqual([]);
    validity.resolve(true);
    await submitting.promise;
    gate.speechStarted("undo-while-pending", 1_600);
    expect(gate.undoRefusal()).toBe("confirmation-pending");
    expect(gate.propose(PROPOSAL)).toEqual({
      error: "confirmation-pending",
    });
    expect(gate.open()).toBe(false);

    submission.resolve();
    await gate.settled();
    expect(submitted).toEqual([SETTLE]);
    gate.speechStarted("later-explicit-undo", 1_800);
    expect(gate.undoRefusal()).toBeUndefined();
    expect(gate.propose(PROPOSAL)).toEqual({
      proposal: "p2",
      readBack: PROPOSAL.readBack,
    });
    gate.end();
  });
});
