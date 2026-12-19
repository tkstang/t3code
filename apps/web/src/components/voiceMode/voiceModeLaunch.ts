// Custom (tkstang/voice): where a launch by voice goes, and the model and mode a new thread there
// starts with, as the new-thread button would choose them. See fork/features/voice.md.
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";

import { resolveProjectDefaultProviderModelSelection } from "../../providerInstances";
import { readProjects } from "../../state/entities";
import { readEnvironment, readEnvironmentProviders } from "../../state/environments";
import { machineLeadsClash, type LaunchTarget } from "./proposals.logic";
import { allMachineLabels } from "./voiceModeReads";
import type { VoiceMachine } from "./voiceReads.logic";

const fold = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, " ")
    .trim();

/** One match by folded name, else a closed code. */
function pick<T>(
  candidates: readonly T[],
  name: (candidate: T) => string,
  wanted: string,
  codes: { readonly none: string; readonly many: string },
): T | { readonly code: string } {
  const folded = fold(wanted);
  if (folded === "") return { code: codes.none };
  const exact = candidates.filter((candidate) => fold(name(candidate)) === folded);
  const found =
    exact.length > 0
      ? exact
      : candidates.filter((candidate) => fold(name(candidate)).includes(folded));
  if (found.length === 0) return { code: codes.none };
  return found.length === 1 ? (found[0] as T) : { code: codes.many };
}

export async function resolveLaunchTarget(
  machines: readonly VoiceMachine[],
  machineName: string,
  projectName: string,
): Promise<LaunchTarget | { readonly code: string }> {
  const machine = pick(machines, (entry) => entry.label, machineName, {
    none: "machine-not-found",
    many: "machine-ambiguous",
  });
  if ("code" in machine) return machine;
  if (!machine.connected) return { code: "not-connected" };
  // A launch reads back "on <machine> in <project>". Another machine's projects may not be loaded,
  // so its name alone must not run into this one's lead: the same name, or one name being the
  // other plus " in …", could let the machine and project trade words.
  const clash = allMachineLabels().some(
    ({ environmentId, label }) =>
      environmentId !== machine.environmentId && machineLeadsClash(machine.label, label),
  );
  if (clash) return { code: "destination-ambiguous" };
  const environmentId = machine.environmentId as EnvironmentId;
  const projects = readProjects().filter((project) => project.environmentId === environmentId);
  const project = pick(projects, (entry) => entry.title, projectName, {
    none: "project-not-found",
    many: "project-ambiguous",
  });
  if ("code" in project) return project;
  const settings = readEnvironment(environmentId)?.serverConfig?.settings;
  if (settings === undefined) return { code: "not-connected" };
  const projectId = project.id as ProjectId;
  const providers = readEnvironmentProviders(environmentId) ?? [];
  const resolved = resolveProjectSettings(settings, projectId, project).settings;
  const configured =
    resolved.defaultModelSelection ??
    resolveProjectDefaultProviderModelSelection(providers, settings, projectId);
  const resolution = resolveNewThreadModelSelection({
    defaultSelection: configured,
    fallbackSelection: settings.fallbackModelSelection ?? null,
    providers,
    settings,
    projectId,
    now: Date.now(),
  });
  const selection = resolution.fallback ? resolution.selection : configured;
  if (selection == null) return { code: "no-default-model" };
  return {
    environmentId,
    projectId,
    machine: machine.label,
    project: project.title,
    modelSelection: selection,
    provider:
      providers.find((entry) => entry.instanceId === selection.instanceId)?.displayName ??
      selection.instanceId,
    driver: providers.find((entry) => entry.instanceId === selection.instanceId)?.driver ?? "",
    // Offline machines too: Thomas may mean one, and its words must not match this one.
    otherDestinations: machines.flatMap((entry) =>
      readProjects()
        .filter(
          (other) =>
            other.environmentId === entry.environmentId &&
            !(other.environmentId === environmentId && other.id === project.id),
        )
        .map((other) => ({ machine: entry.label, project: other.title })),
    ),
    runtimeMode: resolved.defaultRuntimeMode,
  };
}
