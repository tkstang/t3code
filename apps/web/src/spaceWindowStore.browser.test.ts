// Custom (tkstang/space-window). A same-origin iframe stands in for the desktop's popup window:
// it has its own document and events, which is what the store draws into and listens to.
import { expect, it, vi } from "vite-plus/test";

import { stubGlobal } from "../test/render";
import {
  closeAllSpaceWindows,
  openSpaceWindow,
  setSpaceWindowTarget,
  useSpaceWindowStore,
} from "./spaceWindowStore";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";

const loadChat = () =>
  Promise.resolve({
    ChatView: () => null,
    ensurePierreIconSprite: () => {},
  } as unknown as typeof import("./components/threadPopoutChat"));

function setup() {
  const bridge = {
    allowThreadPopout: vi.fn(() => Promise.resolve()),
    revealThreadPopout: vi.fn(() => Promise.resolve()),
  };
  const stopBridge = stubGlobal("desktopBridge", bridge);
  const frames: HTMLIFrameElement[] = [];
  const open = vi.spyOn(window, "open").mockImplementation(() => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    frames.push(frame);
    return frame.contentWindow;
  });
  return {
    bridge,
    open,
    [Symbol.dispose]() {
      closeAllSpaceWindows();
      open.mockRestore();
      for (const frame of frames) frame.remove();
      stopBridge[Symbol.dispose]();
    },
  };
}

const windowOf = (spaceId: string) =>
  useSpaceWindowStore.getState().windows.find((entry) => entry.spaceId === spaceId);

it("opens one window per Space and raises it when asked again", async () => {
  using env = setup();
  await Promise.all([openSpaceWindow("work", loadChat), openSpaceWindow("work", loadChat)]);
  expect(env.open).toHaveBeenCalledTimes(1);
  const work = windowOf("work")!;
  expect(work.name).toMatch(/^t3-space-window:\d+$/);
  expect(env.bridge.allowThreadPopout).toHaveBeenCalledWith(work.name);
  expect(env.open).toHaveBeenCalledWith("about:blank", work.name, "popup");

  expect(await openSpaceWindow("work", loadChat)).toBe(true);
  expect(env.open).toHaveBeenCalledTimes(1);
  expect(env.bridge.revealThreadPopout).toHaveBeenCalledWith(work.name);

  await openSpaceWindow("notes", loadChat);
  const notes = windowOf("notes")!;
  expect(notes.name).not.toBe(work.name);
  expect(useSpaceWindowStore.getState().windows).toHaveLength(2);
});

it("forgets a window the user closes, with its open thread", async () => {
  using _env = setup();
  await openSpaceWindow("work", loadChat);
  await openSpaceWindow("notes", loadChat);
  const work = windowOf("work")!;
  setSpaceWindowTarget("work", {
    kind: "server",
    threadRef: { environmentId: EnvironmentId.make("local"), threadId: ThreadId.make("thread-1") },
  });
  expect(useSpaceWindowStore.getState().openTargets.work).toBeDefined();

  work.window.dispatchEvent(new Event("pagehide"));
  expect(windowOf("work")).toBeUndefined();
  expect(useSpaceWindowStore.getState().openTargets.work).toBeUndefined();
  expect(windowOf("notes")).toBeDefined();
});

it("closes every window, and one still opening", async () => {
  using env = setup();
  await openSpaceWindow("work", loadChat);
  const work = windowOf("work")!;
  const close = vi.spyOn(work.window, "close");
  // The desktop has not answered yet when everything closes.
  let allow!: () => void;
  env.bridge.allowThreadPopout.mockImplementationOnce(
    () => new Promise<void>((resolve) => (allow = resolve)),
  );
  const pending = openSpaceWindow("notes", loadChat);

  closeAllSpaceWindows();
  allow();
  await pending;
  expect(close).toHaveBeenCalled();
  expect(useSpaceWindowStore.getState().windows).toEqual([]);
  expect(env.open).toHaveBeenCalledTimes(1);
});
