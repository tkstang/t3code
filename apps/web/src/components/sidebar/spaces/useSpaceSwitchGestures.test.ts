import { describe, expect, it } from "vite-plus/test";

import { resolveSpaceShortcut } from "./useSpaceSwitchGestures";

const key = (overrides: Partial<Parameters<typeof resolveSpaceShortcut>[0]>) => ({
  defaultPrevented: false,
  ctrlKey: true,
  altKey: true,
  metaKey: false,
  shiftKey: false,
  repeat: false,
  key: "",
  code: "",
  ...overrides,
});

describe("resolveSpaceShortcut", () => {
  it("reads Ctrl+Alt arrows and digits by physical key", () => {
    expect(resolveSpaceShortcut(key({ code: "ArrowLeft" }))).toEqual({
      kind: "step",
      direction: -1,
    });
    expect(resolveSpaceShortcut(key({ code: "Digit2", key: "™" }))).toEqual({
      kind: "pick",
      index: 2,
    });
  });

  it("leaves Shift variants, repeats and other modifiers alone", () => {
    expect(resolveSpaceShortcut(key({ code: "Digit2", shiftKey: true }))).toBeNull();
    expect(resolveSpaceShortcut(key({ code: "ArrowRight", repeat: true }))).toBeNull();
    expect(resolveSpaceShortcut(key({ code: "Digit2", metaKey: true }))).toBeNull();
    expect(resolveSpaceShortcut(key({ code: "Digit2", altKey: false }))).toBeNull();
  });
});
