// Custom (tkstang/voice): voice's reads over the page's T3 state, across every connected
// environment. See fork/features/voice.md.
import {
  createEnvironmentRpcQueryAtomFamily,
  executeAtomQuery,
} from "@t3tools/client-runtime/state/runtime";
import { ORCHESTRATION_V2_WS_METHODS, type EnvironmentId, type ThreadId } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readProjects, readVisibleThreadShells } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { environmentThreadShells } from "../../state/threads";
import { environmentSummaries } from "../../state/presentation";
import { resolveEnvironmentNickname } from "../sidebar/spaces/sidebarSpaces.logic";
import { useSidebarSpacesStore } from "../sidebar/spaces/sidebarSpacesStore";
import {
  voiceThreadItems,
  voiceThreadState,
  type VoiceMachine,
  type VoiceReads,
} from "./voiceReads.logic";

// One read per call: no chat subscription and no visit, so reading never marks a thread read.
const projectionQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "voice-thread-read",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
  staleTimeMs: 0,
  idleTtlMs: 0,
});

const SEARCH_LIMIT = 20;

function machines(): VoiceMachine[] {
  const nicknames = useSidebarSpacesStore.getState().environmentNicknames;
  return appAtomRegistry
    .get(environmentSummaries.environmentsAtom)
    .filter((summary) => summary.isEnabled)
    .map((summary) => ({
      environmentId: summary.environmentId,
      label: resolveEnvironmentNickname(nicknames, summary.environmentId, summary.environmentLabel),
      connected: summary.connectionState === "connected",
      expectedOffline: summary.isExpectedOffline === true,
    }));
}

/** Every environment's sidebar name, disabled and offline ones too. */
export function allMachineLabels(): { readonly environmentId: string; readonly label: string }[] {
  const nicknames = useSidebarSpacesStore.getState().environmentNicknames;
  return appAtomRegistry.get(environmentSummaries.environmentsAtom).map((summary) => ({
    environmentId: summary.environmentId,
    label: resolveEnvironmentNickname(nicknames, summary.environmentId, summary.environmentLabel),
  }));
}

/** Calls `listener` whenever the threads `items` reads change. */
export function onVoiceThreadsChanged(listener: () => void): () => void {
  return appAtomRegistry.subscribe(environmentThreadShells.visibleThreadShellsAtom, listener);
}

export const voiceModeReads: VoiceReads = {
  machines,
  items: () => {
    const labels = new Map(machines().map((machine) => [machine.environmentId, machine.label]));
    const projects = new Map(
      readProjects().map((project) => [`${project.environmentId}:${project.id}`, project.title]),
    );
    return voiceThreadItems(readVisibleThreadShells(), {
      now: new Date().toISOString(),
      projectTitle: (environmentId, projectId) => projects.get(`${environmentId}:${projectId}`),
      machine: (environmentId) => labels.get(environmentId) ?? "an unnamed environment",
    });
  },
  read: async (environmentId, threadId) => {
    const result = await executeAtomQuery(
      appAtomRegistry,
      projectionQuery({
        environmentId: environmentId as EnvironmentId,
        input: { threadId: threadId as ThreadId, acceptPrunedOffWindowMessages: true },
      }),
      { reportFailure: false, refresh: true },
    );
    return result._tag === "Success" ? voiceThreadState(result.value) : "thread-unavailable";
  },
  search: async (environmentId, query) => {
    const result = await executeAtomQuery(
      appAtomRegistry,
      orchestrationEnvironment.threadSearch({
        environmentId: environmentId as EnvironmentId,
        input: { query, limit: SEARCH_LIMIT },
      }),
      { reportFailure: false, refresh: true },
    );
    return result._tag === "Success"
      ? result.value.matches.map((match) => ({ threadId: match.threadId }))
      : "unavailable";
  },
};
