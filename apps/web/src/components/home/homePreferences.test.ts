import { describe, expect, it } from "vite-plus/test";

import { homeStartupAction, isAppStartupLocation } from "./homePreferences";

describe("Open Home on start", () => {
  it("applies only to the session's first history entry, once", () => {
    expect(isAppStartupLocation({ enabled: true, handled: false, historyIndex: 0 })).toBe(true);
    expect(isAppStartupLocation({ enabled: true, handled: false, historyIndex: undefined })).toBe(
      true,
    );
    // Coming back to "/" later in the session is not startup.
    expect(isAppStartupLocation({ enabled: true, handled: false, historyIndex: 3 })).toBe(false);
    expect(isAppStartupLocation({ enabled: true, handled: true, historyIndex: 0 })).toBe(false);
    expect(isAppStartupLocation({ enabled: false, handled: false, historyIndex: 0 })).toBe(false);
  });

  it("never hides the no-projects setup screen", () => {
    expect(homeStartupAction({ startup: true, hasProjects: true, bootstrapped: false })).toBe(
      "home",
    );
    expect(homeStartupAction({ startup: true, hasProjects: false, bootstrapped: false })).toBe(
      "wait",
    );
    expect(homeStartupAction({ startup: true, hasProjects: false, bootstrapped: true })).toBe(
      "landing",
    );
    expect(homeStartupAction({ startup: false, hasProjects: true, bootstrapped: true })).toBe(
      "landing",
    );
  });
});
