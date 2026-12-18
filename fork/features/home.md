# Home

Branch `tkstang/home-<nightly>`. Code comments on the upstream edits start with
`Custom build:` (the `SidebarChrome.tsx` edits carry none). Home is a `/home` page that shows what needs Thomas across every
connected machine: a scheduled briefing, threads waiting for him, open pull requests
and the latest run of each scheduled task. Opening it never starts an agent or a
draft thread. Everything is derived in the web client from state it already holds, plus a
bounded read of the briefing thread; there is no server change. Decisions live in the `custom-t3` Meta; read them with
`metas orient custom-t3 --part decisions`.

> **Before changing anything here:** if a change would reverse or weaken a decision
> below, stop and ask Thomas. When he agrees, record the new decision in `custom-t3`
> with `replaces` and update this page in the same change.

## Base and upgrade

The branch is cut from the nightly tag itself (`v0.1.17-nightly.20261214.6183` for 6183) and depends on no other fork branch. Most of it is new files under
`apps/web/src/components/home/`, so it usually rebases cleanly. The upstream files it
touches, and so the likely conflicts, are:

- `apps/web/src/routes/_chat.index.tsx`: wraps `<IndexDraftLanding />` in
  `<HomeStartupGate>`.
- `apps/web/src/appInit.tsx`: one call to `captureHomeStartupLocation` right after
  `getRouter(...)` in `startAppServices`.
- `apps/web/src/components/sidebar/SidebarChrome.tsx`: the Home footer item and the
  `<HomeShortcut />` mount.
- `apps/web/src/routeTree.gen.ts`: regenerate it rather than hand-merge.

Upgrade checks in the combined app:

- Home opens from the house icon in the sidebar footer and from ⌘⇧0, without
  starting an agent or a draft thread.
- With Open on start ticked, a launch or reload at `/` lands on Home; reaching `/`
  later from another page opens the normal draft. With no projects, the setup screen
  still shows.
- With a briefing configured, Refresh briefing keeps the previous report on screen
  while the run works, and Open thread goes to the briefing's source thread.
- Keep the three existing briefing schedules; do not create new ones.
- A disconnected machine shows a coverage note on each panel instead of "nothing
  here".

## Page and panels

| Behavior                                                                                                                                                                                                                                                                                                                     | Why                                                                                                                                  | Decision                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| Home is a client-only `/home` route. Its panels read thread shells the sidebar already subscribes to and each connected environment's live scheduled-task list. No server setting, command or contract changes.                                                                                                              | Every field it reads is in the official shell and scheduled-task contracts, so it works against the official server (code comments). | agent call                                  |
| Home has three panels below the briefing: Waiting for you, Open pull requests, and Latest run of each scheduled task.                                                                                                                                                                                                        | Thomas wanted a landing page with automation-fed details such as PRs needing attention and questions waiting for him.                | none recorded (preference mem_6ktcmqfln6y6) |
| Waiting for you lists approvals and questions first, then guest requests, failures, usage limits and unread results, oldest wait first in each group. The status is the sidebar row status, so a runtime failure without a failed run still shows.                                                                           | The row status keeps a runtime failure without a failed run visible (code comment); dropped runtime failures were a review finding.  | agent call (review mem_odxhujkw4xld)        |
| A snoozed thread stays off Waiting for you until T3's own snooze rule raises it again. A settled thread hides its failure or unread result, but a question, approval or guest request on it still shows.                                                                                                                     | Follows T3's snooze and settle rules.                                                                                                | not recorded                                |
| Approvals are dated by the pending request, questions by when they were asked, a runtime failure with no failed run by the thread's last update; other rows by the latest run's end. Ages show as "now", "5m", "3h", "2d" and refresh once a minute.                                                                         | not recorded                                                                                                                         | agent call                                  |
| Open pull requests merges every pull request linked to a live thread, across threads and machines, by host, repository and number. The freshest synced snapshot decides open or closed. Dismissed stack links are left out.                                                                                                  | A stale "open" on one machine must not outvote a newer "merged" on another.                                                          | agent call (review mem_odxhujkw4xld)        |
| Pull requests rank by failing checks, requested changes, conflicts, rebase needed, approved, checks passing, checks running, review required; drafts after non-drafts; then most recently updated.                                                                                                                           | Most urgent first.                                                                                                                   | not recorded                                |
| A linked pull request with no synced snapshot never counts as open. With only such links, the empty message says there are no confirmed open pull requests and gives the unknown count; with open ones listed, a footer gives the count.                                                                                     | The panel must not claim there are none while some states are unknown.                                                               | agent call (review mem_kkyao764adjq)        |
| Clicking a pull request opens it in the in-app Pull requests page, selected and scoped to the linked thread's machine and project, like a PR link in a thread. A modified or middle click, or the in-app setting off, opens it in the browser. Thread opens the most recently updated linked thread; "+N" counts the others. | A click that didn't select the PR was a review finding.                                                                              | agent call (review mem_odxhujkw4xld)        |
| The automation panel shows only the latest run of each scheduled task, labelled as dispatch status (Dispatched, Running, Dispatch failed) plus a separate Blocked by policy badge. Failed, blocked and running tasks come first, then newest. Never-run tasks are left out unless blocked. At most 12 rows.                  | The server keeps no run history, and "succeeded" only means the run started. Overstated badges were a review finding.                | agent call (review mem_odxhujkw4xld)        |
| An automation row's title opens its thread (or the task when it has none); the age opens Settings → Scheduled tasks on that task. Paused tasks show "(Paused)".                                                                                                                                                              | not recorded                                                                                                                         | not recorded                                |
| Each panel tracks every enabled machine as loading, stale, unavailable or ready. Only a panel that heard from every machine may say "nothing here"; otherwise it says Loading, Not available, or "Nothing here from the environments that answered", with a note naming the machines.                                        | Missing data shown as all-clear was a review finding.                                                                                | agent call (review mem_odxhujkw4xld)        |
| Waiting rows show the project. Waiting and automation rows show the machine name only when more than one machine exists. Pull request rows show the repository and number instead.                                                                                                                                           | not recorded                                                                                                                         | not recorded                                |

## Briefing

| Behavior                                                                                                                                                                                                                                                                                                                                                                                                                           | Why                                                                                                                                           | Decision                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Home shows a briefing at the top with a Refresh briefing button. Thomas chose daily runs at 8 AM, noon and 4 PM Central. The schedules are three fixed-time scheduled tasks on the Dev Mini, not code.                                                                                                                                                                                                                             | An at-a-glance summary across his machines, refreshable between scheduled updates.                                                            | dec_ltatngoq7wdr                                |
| The briefing is read from a scheduled thread, not fetched from Switchboard. A scheduled task counts as a briefing when it is fixed-time, fresh-session, and its prompt starts with `[T3 Home briefing v1]` on its own line. The report is the last completed assistant reply of that task's run that starts with a `HOME BRIEFING` line.                                                                                           | Switchboard can't be called from the custom frontend (no CORS, exact origins, act-capable tokens). A briefing thread works today.             | agent call (mem_zo7cf7mfx7ky, mem_odxhujkw4xld) |
| All briefing tasks must point at one thread. If they point at different threads or machines, the panel says "Multiple briefing threads found" and shows no report.                                                                                                                                                                                                                                                                 | not recorded                                                                                                                                  | agent call                                      |
| Only a completed run of a briefing task (or a restart, manual or usage-limit continuation of one) can replace the report. Other turns in the thread are ignored.                                                                                                                                                                                                                                                                   | "Succeeded" on a scheduled task means dispatch, not an answer.                                                                                | agent call                                      |
| During a refresh the previous report stays on screen with "Refreshing…". If a long turn pushes it out of the server's bounded window, the last parsed report is kept in memory for the same thread and schedules (15-minute idle limit).                                                                                                                                                                                           | A long turn can push the last report out of the server's bounded window (code comment).                                                       | agent call                                      |
| The header shows "Updated" time, the next scheduled run, or "Schedule paused" / "Blocked by policy" when none is due. Open thread goes to the briefing's source thread and names the machine when there are several.                                                                                                                                                                                                               | not recorded                                                                                                                                  | agent call                                      |
| Refresh runs the task whose slot ran last (if it is enabled and not blocked), else the first enabled unblocked one, else the first unblocked one. It is disabled without operate permission, while a run is going, while the thread waits on Thomas or has a held queued run, and while loading. A held run, a waiting thread and a running refresh each show a message; so do a failed start, a failed run and a lost connection. | The dispatch reply can beat the shell event, so the new run is read before another click is allowed (code comment). The rest is not recorded. | agent call                                      |
| Report lines starting with Next, Waiting, Progress or Coverage get a label column; Coverage is muted. Duplicate lines are dropped.                                                                                                                                                                                                                                                                                                 | not recorded                                                                                                                                  | not recorded                                    |
| Home reads only a bounded window of the briefing thread: no chat subscription, no visit mark (it does not mark the thread read), no local transcript cache, no Switchboard credentials.                                                                                                                                                                                                                                            | not recorded                                                                                                                                  | agent call                                      |

## Open on start and the shortcut

| Behavior                                                                                                                                                                                                                                            | Why                                                                                                                                                                                              | Decision                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| "Open on start" is a checkbox in the Home header, off by default, stored per device.                                                                                                                                                                | Optional; the draft landing stays the default.                                                                                                                                                   | none recorded (rollup: "Optional open on start")       |
| It applies only when the document loaded at `/` (a launch, or a reload there) and only to the index route's first decision. Reaching `/` later from another page opens the normal draft.                                                            | Redirecting every visit to `/` was a review finding; detection by history index was another.                                                                                                     | agent call (review mem_odxhujkw4xld, mem_kkyao764adjq) |
| Home replaces the draft landing only once a non-archived project exists. With none, it waits until every machine has bootstrapped, then shows the landing (the setup screen). Once the landing shows, adding a project there does not jump to Home. | The no-projects setup screen must never be hidden.                                                                                                                                               | agent call                                             |
| A Home icon is the first item in the sidebar footer row, before Settings. Unlike Pull requests, Issues and Usage, it can't be hidden in the navigation settings.                                                                                    | not recorded                                                                                                                                                                                     | not recorded                                           |
| ⌘⇧0 (Ctrl+Shift+0 off Mac) opens Home. It yields to any user or server keybinding on the chord, a focused terminal or preview, dialogs, menus, listboxes, the command palette, open modals, key repeat, keybinding capture and IME composition.     | Mod+Shift+0 was free in the defaults (Mod+0 is zoom reset). It stays client-side because keybinding commands are a server-validated enum; a real `home.open` command would need a server change. | agent call                                             |

## Known issues

- The shortcut label in the Home header is always "⌘⇧0", also on Windows and Linux
  where the chord is Ctrl+Shift+0.
- The retained briefing lives only in memory. After a reload during a long briefing
  turn that pushed the last report out of the server's window, the panel shows no
  report until the run completes.
- Home ignores the fork's Hidden threads rules: a hidden thread that is waiting, or
  links a pull request, still appears on Home. Home uses upstream's tag filter only.
- Checked, not a live issue: `HomeStartupGate` renders nothing with Open on start on,
  no project and machines still bootstrapping, so `IndexDraftLanding`'s 5-second
  primary fallback never starts. That fallback only picks among existing projects,
  and the landing itself renders nothing in that state, so the screen is the same.
  With any project, Home opens immediately without waiting for the primary.

## Key files

- `apps/web/src/components/home/HomePage.tsx`: the page, panels, rows and the PR
  opener.
- `apps/web/src/components/home/homePage.logic.ts`: pure derivations (waiting,
  pull requests, automation runs, coverage, `latestBriefing`). Tests in
  `homePage.logic.test.ts`.
- `apps/web/src/components/home/HomeBriefing.tsx`: briefing panel, task marker
  `[T3 Home briefing v1]`, refresh logic.
- `apps/web/src/components/home/homePreferences.ts`: Open on start, startup
  detection, shortcut match. Tests in `homePreferences.test.ts`.
- `apps/web/src/components/home/HomeStartupGate.tsx` and `HomeShortcut.tsx`.
- `apps/web/src/routes/_chat.home.tsx`: the route.

Storage: Open on start is `localStorage["tkstang:home:open-on-start"]` (`"true"` or
absent), per device. Nothing else is stored; the retained briefing is in memory only.

The briefing contract lives outside this repo: the scheduled task's prompt must start
with `[T3 Home briefing v1]` and the agent's reply with `HOME BRIEFING`. Changing either
side alone empties the panel.

## Constraints shared with the rest of the fork

- English-only strings; the translation catalogs stay untouched and the i18n step
  of `check:changed` is the accepted failure. Home reuses existing translated
  strings where the text is identical. (dec_a5lwoosesmiv)

## Ports

Conflicts that needed judgment when the feature moved to a new nightly (`fork/dry-run.sh` prints these).

- **6288** (2026-12-15), no conflict: `hasUnseenCompletion` now reads `source.latestRunQuiet`, so `HomeThread` picks it alongside `pendingRuntimeRequest`. Waiting for you lists the new `action` status (#55660, a wait on a manual step, `input` before 6288) as Input.
