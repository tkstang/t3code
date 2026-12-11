import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "../lib/storage";
import { randomUUID } from "../lib/utils";
import {
  addPaneBeside,
  dissolveSplit,
  EMPTY_SPLIT_PANES_STATE,
  removeThreadFromSplits,
  replacePane,
  sanitizeSplitPanesState,
  setSplitRatios,
  type AddPaneResult,
  type SplitPanesState,
} from "./splitPanes.logic";

interface SplitPanesStore extends SplitPanesState {
  addPaneBeside: (
    anchor: ScopedThreadRef,
    dropped: ScopedThreadRef,
    position?: number,
  ) => AddPaneResult["kind"];
  replacePane: (target: ScopedThreadRef, dropped: ScopedThreadRef) => void;
  removeThread: (ref: ScopedThreadRef) => void;
  setRatios: (splitId: string, ratios: ReadonlyArray<number>) => void;
  dissolve: (splitId: string) => void;
}

/** Saved splits, per browser profile. Client-only: nothing here reaches the server. */
export const useSplitPanesStore = create<SplitPanesStore>()(
  persist(
    (set, get) => ({
      ...EMPTY_SPLIT_PANES_STATE,
      addPaneBeside: (anchor, dropped, position) => {
        const result = addPaneBeside(get(), anchor, dropped, randomUUID, position);
        if (result.kind === "added") set({ splits: result.state.splits });
        return result.kind;
      },
      replacePane: (target, dropped) => set({ splits: replacePane(get(), target, dropped).splits }),
      removeThread: (ref) => set({ splits: removeThreadFromSplits(get(), ref).splits }),
      setRatios: (splitId, ratios) =>
        set({ splits: setSplitRatios(get(), splitId, ratios).splits }),
      dissolve: (splitId) => set({ splits: dissolveSplit(get(), splitId).splits }),
    }),
    {
      name: "t3code-fork:split-panes:v1",
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      version: 1,
      partialize: (state) => ({ splits: state.splits }),
      merge: (persisted, current) => ({ ...current, ...sanitizeSplitPanesState(persisted) }),
    },
  ),
);
