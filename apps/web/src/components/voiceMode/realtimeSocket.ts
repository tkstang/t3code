// Custom (tkstang/voice): the page's Realtime WebSocket (decision V2). See fork/features/voice.md.
import { REALTIME_URL, type ConnectRealtime, type ConnectResult } from "./realtime.logic";

const HANDSHAKE_TIMEOUT_MS = 10_000;

/**
 * `wss://api.openai.com/v1/realtime?model=<model>`, authenticated by OpenAI's browser method: the
 * short-lived key as an `openai-insecure-api-key.` subprotocol. The key is used for the upgrade and
 * dropped. A browser socket reports no status for a refused upgrade, and its error is never read.
 */
export const browserRealtime: ConnectRealtime = (options, handlers) =>
  new Promise<ConnectResult>((resolve) => {
    let socket: WebSocket;
    try {
      socket = new WebSocket(`${REALTIME_URL}?model=${encodeURIComponent(options.model)}`, [
        "realtime",
        `openai-insecure-api-key.${options.apiKey}`,
      ]);
    } catch {
      resolve({ ok: false, code: "voice-socket-failed" });
      return;
    }
    let open = false;
    let settled = false;
    let closedLocally = false;
    const settle = (result: ConnectResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(result);
    };
    const timeout = setTimeout(() => {
      settle({ ok: false, code: "voice-socket-failed" });
      closedLocally = true;
      socket.close();
    }, HANDSHAKE_TIMEOUT_MS);
    socket.addEventListener("open", () => {
      open = true;
      settle({
        ok: true,
        transport: {
          send: (event) => {
            if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event));
          },
          close: () => {
            closedLocally = true;
            socket.close();
          },
        },
      });
    });
    socket.addEventListener("message", (message: MessageEvent) => {
      if (typeof message.data !== "string") return;
      let value: unknown;
      try {
        value = JSON.parse(message.data);
      } catch {
        return;
      }
      handlers.event(value);
    });
    socket.addEventListener("error", () => settle({ ok: false, code: "voice-socket-failed" }));
    socket.addEventListener("close", () => {
      settle({ ok: false, code: "voice-socket-failed" });
      if (open && !closedLocally) handlers.closed();
    });
  });
