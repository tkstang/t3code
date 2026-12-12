import { describe, expect, it, vi } from "vite-plus/test";

import { homeStartupAction, isAppStartupLocation } from "./homePreferences";

describe("Open Home on start", () => {
  it("applies when this document loaded at the index route, once", () => {
    // A reload at "/" opens Home wherever that entry sits in history: no history index is read.
    expect(
      isAppStartupLocation({ enabled: true, handled: false, documentStartPathname: "/" }),
    ).toBe(true);
    // The document loaded elsewhere and the user went to "/" later: not startup.
    expect(
      isAppStartupLocation({
        enabled: true,
        handled: false,
        documentStartPathname: "/settings",
      }),
    ).toBe(false);
    expect(
      isAppStartupLocation({ enabled: true, handled: false, documentStartPathname: null }),
    ).toBe(false);
    // Consumed: coming back to "/" in the same document keeps the draft landing.
    expect(isAppStartupLocation({ enabled: true, handled: true, documentStartPathname: "/" })).toBe(
      false,
    );
    expect(
      isAppStartupLocation({ enabled: false, handled: false, documentStartPathname: "/" }),
    ).toBe(false);
  });

  it("keeps the first captured location and consumes the decision once", async () => {
    vi.resetModules();
    const preferences = await import("./homePreferences");
    expect(preferences.readHomeStartup(true)).toBe(false);
    preferences.captureHomeStartupLocation("/");
    // A later capture (HMR re-running bootstrap, say) does not move this document's start.
    preferences.captureHomeStartupLocation("/settings");
    expect(preferences.readHomeStartup(true)).toBe(true);
    preferences.markHomeStartupHandled();
    expect(preferences.readHomeStartup(true)).toBe(false);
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
