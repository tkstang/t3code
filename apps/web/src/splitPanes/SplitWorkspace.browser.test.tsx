import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily; importing it here keeps its first transform out of the timeout.
import "~/components/ChatView";
import { readComposerDraftPrompt } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";
import { useSplitPanesStore } from "./splitPanesStore";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

const embeddedPane = (threadId: string) =>
  document.querySelector<HTMLElement>(`[data-side-chat-pane="${threadId}"]`);

it("a saved split follows the route, keeps composers apart and gives other threads full view", async () => {
  const a = threadWithHistory("thread-split-a", 1);
  const b = threadWithHistory("thread-split-b", 1);
  const c = threadWithHistory("thread-split-c", 1);
  using _environment = installFakeEnvironment([a, b, c]);
  using _splits = { [Symbol.dispose]: () => useSplitPanesStore.setState({ splits: [] }) };
  await page.viewport(1600, 900);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const refA = scopeThreadRef(ENVIRONMENT_ID, a.id);
  const refB = scopeThreadRef(ENVIRONMENT_ID, b.id);
  expect(useSplitPanesStore.getState().addPaneBeside(refA, refB)).toBe("added");

  const router = getRouter(createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${a.id}`] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  // Both threads are live side by side: A is routed, B is the embedded pane.
  await expect.element(page.getByText(`Answer 0 for ${a.id}.`)).toBeVisible();
  await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
  expect(embeddedPane(b.id)).not.toBeNull();
  expect(embeddedPane(a.id)).toBeNull();

  // Typing in B's composer drafts into B only.
  const editorB = embeddedPane(b.id)!.querySelector<HTMLElement>('[data-testid="composer-editor"]');
  expect(editorB).not.toBeNull();
  await userEvent.click(editorB!);
  await cdp().send("Input.insertText", { text: "only for b" });
  await vi.waitFor(() => expect(readComposerDraftPrompt(refB)).toContain("only for b"));
  expect(readComposerDraftPrompt(refA) ?? "").not.toContain("only for b");

  // A sidebar click on B (a route change) focuses B's pane: A becomes the embedded one.
  await router.navigate({ to: `/${ENVIRONMENT_ID}/${b.id}` });
  await vi.waitFor(() => expect(embeddedPane(a.id)).not.toBeNull());
  expect(embeddedPane(b.id)).toBeNull();
  await expect.element(page.getByText(`Answer 0 for ${a.id}.`)).toBeVisible();

  // A thread outside the split shows alone.
  await router.navigate({ to: `/${ENVIRONMENT_ID}/${c.id}` });
  await expect.element(page.getByText(`Answer 0 for ${c.id}.`)).toBeVisible();
  await vi.waitFor(() => expect(document.querySelector("[data-split-pane]")).toBeNull());
  expect(embeddedPane(a.id)).toBeNull();
});
