import { describe, expect, it } from "vite-plus/test";

import {
  isEarlyEcho,
  AFFIRMATIVES,
  confirms,
  isAffirmative,
  isEcho,
  normalizeSpoken,
  numberWords,
  READ_BACK_CLOSING,
  saysReadBack,
} from "./readback.logic";

// The read-back words (voice design §8): normalization, the affirmative
// phrases and the echo rule.

describe("normalizeSpoken", () => {
  it("folds case, punctuation, spacing and numbers into words", () => {
    expect(normalizeSpoken("  Reply to Retry: 'Cap it at 10 minutes.'  ")).toBe(
      "reply to retry cap it at ten minutes",
    );
    expect(normalizeSpoken("2,000 or 2000 tries")).toBe("two thousand or two thousand tries");
    expect(normalizeSpoken("claude-opus-5-5")).toBe("claude opus five five");
    expect(normalizeSpoken("Opus 5.5")).toBe("opus five point five");
    expect(normalizeSpoken("Okay — to proceed?")).toBe("okay to proceed");
  });

  it("spells numbers", () => {
    expect(numberWords("0")).toBe("zero");
    expect(numberWords("15")).toBe("fifteen");
    expect(numberWords("42")).toBe("forty two");
    expect(numberWords("100")).toBe("one hundred");
    expect(numberWords("1999")).toBe("one thousand nine hundred ninety nine");
    expect(numberWords("3000000")).toBe("three million");
    expect(numberWords("12345678901234")).toBe(
      "one two three four five six seven eight nine zero one two three four",
    );
  });
});

describe("saysReadBack", () => {
  const readBack = `Reply to Retry webhooks: 'Cap it at 10 minutes.' ${READ_BACK_CLOSING}`;

  it("matches the read-back however the transcript spells numbers and punctuation", () => {
    expect(
      saysReadBack('Reply to retry webhooks, "cap it at ten minutes". Okay to proceed?', readBack),
    ).toBe(true);
  });

  it("refuses any word that differs, is missing or added, and an empty transcript", () => {
    expect(
      saysReadBack("Reply to retry webhooks: cap it at 11 minutes. Okay to proceed?", readBack),
    ).toBe(false);
    expect(saysReadBack("Reply to retry webhooks. Okay to proceed?", readBack)).toBe(false);
    expect(saysReadBack(`Sure! ${readBack}`, readBack)).toBe(false);
    expect(saysReadBack("", "")).toBe(false);
  });
});

describe("confirmation words", () => {
  it("accepts exactly the affirmative phrases, as whole utterances", () => {
    for (const phrase of AFFIRMATIVES) {
      expect(isAffirmative(phrase)).toBe(true);
    }
    expect(isAffirmative("Yes.")).toBe(true);
    expect(isAffirmative("  Go ahead!  ")).toBe(true);
    for (const utterance of [
      "did you say yes",
      "I didn't say yes",
      "yes, but wait",
      "no",
      "okay",
      "yes yes",
      "sure",
      "proceed",
      "",
    ]) {
      expect(isAffirmative(utterance)).toBe(false);
    }
  });

  it("keeps the closing's words out of the affirmative phrases", () => {
    for (const word of normalizeSpoken(READ_BACK_CLOSING).split(" ")) {
      expect(isAffirmative(word)).toBe(false);
    }
  });

  it("treats words that all appear in order in the read-back as echo", () => {
    const readBack = `Reply to Deploys: 'Yes, go ahead with the rollout.' ${READ_BACK_CLOSING}`;
    expect(isEcho("yes", readBack)).toBe(true);
    expect(isEcho("go ahead", readBack)).toBe(true);
    expect(isEcho("ahead go", readBack)).toBe(false);
    // So that read-back can't be confirmed by "yes" or "go ahead"...
    expect(confirms("yes", readBack)).toBe(false);
    expect(confirms("go ahead", readBack)).toBe(false);
    // ...but any other affirmative phrase still works.
    expect(confirms("yep", readBack)).toBe(true);
    expect(confirms("do it", readBack)).toBe(true);
  });

  it("confirms an ordinary read-back with a plain yes", () => {
    const readBack = `Settle Stoa needs-review sweep. ${READ_BACK_CLOSING}`;
    expect(confirms("Yes.", readBack)).toBe(true);
    expect(confirms("did you say yes", readBack)).toBe(false);
  });

  it("says a leading zero digit by digit, so 001 and 1 differ", () => {
    expect(normalizeSpoken("Build 001")).toBe("build zero zero one");
    expect(normalizeSpoken("Build 1")).toBe("build one");
  });

  it("ignores an early turn only as a run of three read-back words that doesn't open with a refusal", () => {
    const readBack = "Reply to Retry webhooks, on Studio: 'No changes needed'. Okay to proceed?";
    expect(isEarlyEcho("okay to proceed", readBack)).toBe(true);
    expect(isEarlyEcho("no", readBack)).toBe(false);
    expect(isEarlyEcho("no changes needed", readBack)).toBe(false);
    expect(isEarlyEcho("to proceed", readBack)).toBe(false);
  });
});
