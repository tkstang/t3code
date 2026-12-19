// Custom (tkstang/voice): ported from Switchboard src/core/voice/readback.ts at 782442c.
/**
 * The words of a read-back and its confirmation (voice design §8): how the
 * core compares what the model said with the read-back it wrote, and how
 * it decides that Thomas's own turn is a yes. Pure: no clock, no session.
 */

/** Every read-back ends with this closing; its words aren't affirmative phrases. */
export const READ_BACK_CLOSING = "Okay to proceed?";

/**
 * The whole utterances that confirm (§8). Matching is of the whole
 * normalized utterance, never a substring.
 */
export const AFFIRMATIVES: readonly string[] = [
  "yes",
  "yes please",
  "yeah",
  "yep",
  "confirm",
  "do it",
  "go ahead",
];

const AFFIRMATIVE_SET: ReadonlySet<string> = new Set(AFFIRMATIVES);

const ONES = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES: readonly [number, string][] = [
  [1_000_000_000, "billion"],
  [1_000_000, "million"],
  [1_000, "thousand"],
];

/** A whole number in words ("2000" → "two thousand"); digit by digit past a trillion. */
export function numberWords(digits: string): string {
  const value = Number(digits);
  // A leading zero is said digit by digit, so "001" and "1" stay apart.
  if (
    (digits.length > 1 && digits.startsWith("0")) ||
    !Number.isSafeInteger(value) ||
    value >= 1_000_000_000_000
  ) {
    return [...digits].map((digit) => ONES[Number(digit)]).join(" ");
  }
  return wordsOf(value);
}

function wordsOf(value: number): string {
  if (value < 20) {
    return ONES[value] as string;
  }
  if (value < 100) {
    const rest = value % 10;
    return `${TENS[Math.floor(value / 10)]}${rest === 0 ? "" : ` ${ONES[rest]}`}`;
  }
  if (value < 1000) {
    const rest = value % 100;
    return `${ONES[Math.floor(value / 100)]} hundred${rest === 0 ? "" : ` ${wordsOf(rest)}`}`;
  }
  for (const [scale, name] of SCALES) {
    if (value >= scale) {
      const rest = value % scale;
      return `${wordsOf(Math.floor(value / scale))} ${name}${rest === 0 ? "" : ` ${wordsOf(rest)}`}`;
    }
  }
  return ONES[0] as string;
}

/**
 * Spoken text as comparable words (§8): case folded, numbers as words
 * ("2,000" and "two thousand" agree; "5.5" is "five point five"), every
 * other character that isn't a letter or digit treated as a space, and
 * spacing collapsed.
 */
export function normalizeSpoken(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(\d),(?=\d{3}\b)/gu, "$1")
    .replace(/(\d)\.(\d)/gu, "$1 point $2")
    .replace(/\d+/gu, (digits) => ` ${numberWords(digits)} `)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Whether the model's transcript says the read-back the core wrote. */
export function saysReadBack(transcript: string, readBack: string): boolean {
  const said = normalizeSpoken(transcript);
  return said !== "" && said === normalizeSpoken(readBack);
}

/** Whether a whole utterance is one of the affirmative phrases. */
export function isAffirmative(utterance: string): boolean {
  return AFFIRMATIVE_SET.has(normalizeSpoken(utterance));
}

/**
 * Echo (§8): every word of the utterance appears, in order, in the
 * read-back, so it may be the read-back heard back through the speakers.
 * Echo never confirms.
 */
export function isEcho(utterance: string, readBack: string): boolean {
  const said = normalizeSpoken(utterance).split(" ");
  const heard = normalizeSpoken(readBack).split(" ");
  if (said.length === 0 || said[0] === "") {
    return false;
  }
  let at = 0;
  for (const word of heard) {
    if (word === said[at]) {
      at += 1;
      if (at === said.length) {
        return true;
      }
    }
  }
  return false;
}

/** A turn confirms only as a whole affirmative phrase that isn't echo. */
export function confirms(utterance: string, readBack: string): boolean {
  return isAffirmative(utterance) && !isEcho(utterance, readBack);
}

const REFUSING = new Set(["no", "not", "nope", "don", "dont", "stop", "wait", "cancel", "hold"]);

/**
 * Whether an early turn (inside the guard) is the read-back heard back through the speakers, so
 * it may be ignored: at least three consecutive words of the read-back, not opening with a refusal.
 * Anything else an early turn says refuses, since a lone "no" also appears in many read-backs.
 */
export function isEarlyEcho(utterance: string, readBack: string): boolean {
  const said = normalizeSpoken(utterance);
  const words = said.split(" ");
  if (said === "" || words.length < 3 || REFUSING.has(words[0] ?? "")) return false;
  return ` ${normalizeSpoken(readBack)} `.includes(` ${said} `);
}
