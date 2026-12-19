// Custom (tkstang/voice): ported from Switchboard src/core/redact.ts at 782442c. See fork/features/voice.md.
// Masking is defence in depth: it can't recognise an unlabelled secret. The privacy boundary is
// which fields reach the model at all, and their bounds.

/** What {@link redactClip} did: the text, and whether it was cut. */
export interface Redacted {
  readonly text: string;
  readonly clipped: boolean;
}

/**
 * Masks at most twice `limit` characters, so a crafted long line can't
 * stall the masking patterns (the cut lies past anything shown), then clips
 * to at most `limit` characters, the last one an ellipsis when cut.
 */
export function redactClip(text: string, limit: number): Redacted {
  const cut = text.length > 2 * limit;
  const masked = maskSecrets(cut ? text.slice(0, 2 * limit) : text);
  return masked.length <= limit && !cut
    ? { text: masked, clipped: false }
    : { text: `${masked.slice(0, Math.max(0, limit - 1))}…`, clipped: true };
}

/** {@link redactClip}'s text: masked, then at most `limit` characters. */
export function redact(text: string, limit: number): string {
  return redactClip(text, limit).text;
}

/**
 * Masks values that look like credentials: bearer and basic tokens, `Authorization:` headers,
 * `token=`/`secret=`/`password=`/`key=`-style values (quoted ones to their closing quote), URL
 * passwords, Switchboard client tokens and OpenAI session keys. Pinned by `MASK_CORPUS`.
 */
export function maskSecrets(text: string): string {
  return (
    text
      .replaceAll(
        /\b(Authorization\s*[:=]\s*)("?)(?:(?:Bearer|Basic|Token)\s+)?[^\s"']+/gi,
        "$1$2•••",
      )
      .replaceAll(/\b(Bearer|Basic)\s+[\w.~+/=-]{6,}/gi, "$1 •••")
      .replaceAll(
        // Alternatives never match the same character and the name's parts are bounded to 64
        // characters, so a long word full of keywords can't backtrack quadratically.
        /(?<![\w-])([\w-]{0,64}(?:ticket|token|secret|password|passwd|api[_-]?key|access[_-]?key)[\w-]{0,64})(["']?)(\s*[=:]\s*|\s+)("(?:[^"\\\n]|\\.)*"?|'[^'\n]*'?|[^\s"'&;]+)/gi,
        (match, name: string, closing: string, separator: string, value: string) =>
          // `--token value` and `TOKEN=value` mask; prose like "the token is"
          // keeps its next word unless it is an assignment or a flag.
          /\s+/.test(separator) && separator.trim() === "" && !name.startsWith("-")
            ? match
            : `${name}${closing}${separator}${quoted(value)}`,
      )
      // A bare `key` is a credential only as a query parameter.
      .replaceAll(/([?&]key=)[^\s&#;"']+/gi, "$1•••")
      // Anchored at a word start: unanchored, every position of a long word
      // retried `\w+` to its end, which was quadratic (40,000 characters took
      // about a second). The leftmost match starts at a word start anyway.
      .replaceAll(/\b(\w+:\/\/)[^/\s:@]+:[^/\s@]+@/g, "$1•••@")
      // The owner's client tokens (owner placement design §7) wherever they
      // appear, labelled or not: the prefix exists so they are recognised.
      .replaceAll(/\bsbo_(app|mcp)_[\w-]{16,}/g, "sbo_$1_•••")
      .replaceAll(/\bek_[\w-]{8,}/g, "ek_•••")
  );
}

/** A masked value keeps its quotes: `"•••"`, `'•••'` or `•••`. */
function quoted(value: string): string {
  const quote = value[0] === '"' || value[0] === "'" ? value[0] : "";
  const closed = quote !== "" && value.length > 1 && value.endsWith(quote);
  return `${quote}•••${closed ? quote : ""}`;
}
