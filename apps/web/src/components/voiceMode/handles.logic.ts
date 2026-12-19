// Custom (tkstang/voice): ported from Switchboard src/core/voice/handles.ts at 782442c.
/**
 * Per-session thread handles (voice design §4): the model names a thread
 * `t1`, `t2`, …, never by a T3 ID, environment ID or URL. One table per
 * voice session, dropped when it ends; the same item key keeps its handle
 * for the session's life.
 */
export class HandleTable {
  readonly #byKey = new Map<string, string>();
  readonly #byHandle = new Map<string, string>();

  /** The item key's handle, issuing the next one on first sight. */
  handle(itemKey: string): string {
    let handle = this.#byKey.get(itemKey);
    if (handle === undefined) {
      handle = `t${this.#byKey.size + 1}`;
      this.#byKey.set(itemKey, handle);
      this.#byHandle.set(handle, itemKey);
    }
    return handle;
  }

  /** The item key a handle names, if this session issued it. */
  itemKey(handle: string): string | undefined {
    return this.#byHandle.get(handle);
  }
}
