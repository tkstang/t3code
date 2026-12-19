// Custom (tkstang/voice): asks the Switchboard owner for a 60-second Realtime key (decision V1-A).
// See fork/features/voice.md.
import type { VoiceKeyResult } from "./session.logic";

export type VoiceKeyFailure =
  /** No endpoint or token saved in Settings › Voice mode. */
  | "voice-not-configured"
  /** 401 `unauthenticated`: the token was refused. */
  | "voice-token-rejected"
  /** 429 `daily-limit`. */
  | "voice-daily-limit"
  /** 503 `voice-key-missing`: the owner has no OpenAI key. */
  | "voice-key-missing"
  /** 502 `openai-unavailable`, or any other refusal. */
  | "voice-key-unavailable"
  /** The request never got an answer, or the answer was not a key. */
  | "voice-endpoint-unreachable"
  /** Any other 4xx, such as 400 `host-not-allowed`: the endpoint URL is likely wrong. */
  | "voice-endpoint-refused";

const REQUEST_TIMEOUT_MS = 15_000;
const ERROR_CODES: Readonly<Record<string, VoiceKeyFailure>> = {
  unauthenticated: "voice-token-rejected",
  "daily-limit": "voice-daily-limit",
  "voice-key-missing": "voice-key-missing",
  "openai-unavailable": "voice-key-unavailable",
};
const STATUS_CODES: Readonly<Record<number, VoiceKeyFailure>> = {
  401: "voice-token-rejected",
  429: "voice-daily-limit",
  503: "voice-key-missing",
};

/** `<endpoint>/voice/session-key`, tolerating a trailing slash; undefined when not http(s). */
export function sessionKeyUrl(endpoint: string): string | undefined {
  let url: URL;
  try {
    url = new URL(endpoint.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/voice/session-key`;
  url.search = "";
  url.hash = "";
  return url.toString();
}

/** The response's key fields, checked; the key itself is never logged or shown. */
export function readSessionKey(status: number, body: unknown): VoiceKeyResult {
  const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  if (status === 200) {
    const { key, model, voice } = record;
    if (typeof key === "string" && key.startsWith("ek_") && typeof model === "string")
      return { ok: true, key, model, voice: typeof voice === "string" ? voice : "marin" };
    return { ok: false, code: "voice-endpoint-unreachable" };
  }
  const named =
    typeof record.error === "string"
      ? ERROR_CODES[record.error]
      : typeof record.code === "string"
        ? ERROR_CODES[record.code]
        : undefined;
  return {
    ok: false,
    code:
      named ??
      STATUS_CODES[status] ??
      (status >= 400 && status < 500 ? "voice-endpoint-refused" : "voice-key-unavailable"),
  };
}

export async function fetchSessionKey(
  settings: { readonly endpoint: string; readonly token: string },
  fetcher: typeof fetch = fetch,
): Promise<VoiceKeyResult> {
  const url = sessionKeyUrl(settings.endpoint);
  if (url === undefined || settings.token.trim() === "")
    return { ok: false, code: "voice-not-configured" };
  let response: Response;
  try {
    response = await fetcher(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${settings.token.trim()}` },
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, code: "voice-endpoint-unreachable" };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  return readSessionKey(response.status, body);
}
