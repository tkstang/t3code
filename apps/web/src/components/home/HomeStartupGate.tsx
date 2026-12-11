import { Navigate, useRouter } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";

import { useAllEnvironmentShellsBootstrapped, useProjects } from "../../state/entities";
import {
  homeStartupAction,
  isAppStartupLocation,
  isHomeStartupHandled,
  markHomeStartupHandled,
  readOpenHomeOnStart,
} from "./homePreferences";

/**
 * Wraps the index route's draft landing. With "Open on start" on, the app's first navigation
 * goes to Home instead, but only once a project exists: the no-projects setup screen still shows.
 */
export function HomeStartupGate(props: { readonly children: ReactNode }) {
  const router = useRouter();
  // Decided once per mount from the location the app started on; StrictMode keeps this state.
  const [startup] = useState(() =>
    isAppStartupLocation({
      enabled: readOpenHomeOnStart(),
      handled: isHomeStartupHandled(),
      historyIndex: router.state.location.state.__TSR_index,
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the once-per-session startup window after this mount's decision
  useEffect(() => markHomeStartupHandled(), []);
  const projects = useProjects();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  // Once the landing shows (the setup screen, say), adding a project there must not jump to Home.
  const [landed, setLanded] = useState(false);
  const action = landed
    ? "landing"
    : homeStartupAction({
        startup,
        hasProjects: projects.some((project) => project.archivedAt == null),
        bootstrapped,
      });
  if (action === "landing" && !landed) setLanded(true);
  if (action === "home") return <Navigate to="/home" replace />;
  if (action === "wait") return null;
  return props.children;
}
