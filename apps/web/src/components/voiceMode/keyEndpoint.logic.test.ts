import { describe, expect, it, vi } from "vite-plus/test";

import { fetchSessionKey, readSessionKey, sessionKeyUrl } from "./keyEndpoint.logic";

// The key endpoint contract the Switchboard owner serves (fork decision V1-A).
describe("the voice key endpoint", () => {
  it("builds the route under the endpoint, with or without a trailing slash or base path", () => {
    expect(sessionKeyUrl("https://owner.example.ts.net")).toBe(
      "https://owner.example.ts.net/voice/session-key",
    );
    expect(sessionKeyUrl(" https://owner.example.ts.net/base/ ")).toBe(
      "https://owner.example.ts.net/base/voice/session-key",
    );
    expect(sessionKeyUrl("ftp://owner")).toBeUndefined();
    expect(sessionKeyUrl("not a url")).toBeUndefined();
  });

  it("reads a key and maps each documented refusal", () => {
    expect(
      readSessionKey(200, {
        key: "ek_abc",
        expiresAt: 1,
        model: "gpt-realtime-2.1",
        voice: "marin",
      }),
    ).toEqual({ ok: true, key: "ek_abc", model: "gpt-realtime-2.1", voice: "marin" });
    expect(readSessionKey(200, { key: "sk-long-lived", model: "gpt-realtime-2.1" })).toEqual({
      ok: false,
      code: "voice-endpoint-unreachable",
    });
    expect(readSessionKey(401, { error: "unauthenticated" }).ok).toBe(false);
    const code = (status: number, body: unknown) => {
      const result = readSessionKey(status, body);
      return result.ok ? "ok" : result.code;
    };
    expect(code(401, { error: "unauthenticated" })).toBe("voice-token-rejected");
    expect(code(429, { code: "daily-limit" })).toBe("voice-daily-limit");
    expect(code(503, { error: "voice-key-missing" })).toBe("voice-key-missing");
    expect(code(502, { error: "openai-unavailable" })).toBe("voice-key-unavailable");
    expect(code(429, undefined)).toBe("voice-daily-limit");
    expect(code(500, "oops")).toBe("voice-key-unavailable");
    expect(code(400, { code: "host-not-allowed" })).toBe("voice-endpoint-refused");
    expect(code(405, { code: "method-not-allowed" })).toBe("voice-endpoint-refused");
    expect(code(500, { code: "internal" })).toBe("voice-key-unavailable");
  });

  it("sends the token as a bearer only, and asks for nothing when not configured", async () => {
    const fetcher = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response(JSON.stringify({ key: "ek_abc", model: "gpt-realtime-2.1", voice: "marin" })),
    );
    expect(
      await fetchSessionKey({ endpoint: "", token: "t" }, fetcher as unknown as typeof fetch),
    ).toEqual({ ok: false, code: "voice-not-configured" });
    expect(fetcher).not.toHaveBeenCalled();

    const result = await fetchSessionKey(
      { endpoint: "https://owner.example.ts.net", token: " sbv_token " },
      fetcher as unknown as typeof fetch,
    );
    expect(result.ok).toBe(true);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("https://owner.example.ts.net/voice/session-key");
    expect(init).toMatchObject({
      method: "POST",
      headers: { Authorization: "Bearer sbv_token" },
      credentials: "omit",
    });

    const offline = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(
      await fetchSessionKey(
        { endpoint: "https://owner.example.ts.net", token: "t" },
        offline as unknown as typeof fetch,
      ),
    ).toEqual({ ok: false, code: "voice-endpoint-unreachable" });
  });
});
