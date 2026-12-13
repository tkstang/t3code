# Maintaining the custom T3 frontend

This guide on [the fork’s main branch](https://github.com/tkstang/t3code/tree/main)
is the stable starting point for the custom web client. The official desktop supplies
the bridge and server. Read [the loader guide](../docs/user/custom-frontends.md) and
[development setup](../docs/operations/00_development.md) at the release you run
before changing the frontend.

## Which checkout should I run?

Read the desktop version in **About T3 Code**. Use its numeric nightly suffix
to find `tkstang/custom-<nightly>` in [the fork’s branches](https://github.com/tkstang/t3code/branches/all).
For example, [custom-6120](https://github.com/tkstang/t3code/tree/tkstang/custom-6120)
combines the features selected for that build. The matching `tkstang/fork-tools-<nightly>`
branch carries the release scripts referenced below. Run them from the combined
checkout. The default branch and individual feature branches can omit customizations.

Verify the remote branch and local revision before previewing. The examples assume a
remote called `fork` pointing to `tkstang/t3code`. Check the URL before using it.

```sh
git remote get-url fork
git ls-remote --heads fork 'refs/heads/tkstang/custom-*'
git worktree list
git status -sb
git rev-parse HEAD
git describe --tags --abbrev=0 --match 'v*nightly*'
git merge-base --is-ancestor <expected-feature-commit> HEAD
```

The last command exits zero when that commit is in the checkout's history.
Check rebased changes by their new commit. A successful trial merge or a newer
branch tip alone says nothing about what a running desktop has loaded.

## What to preserve on a nightly upgrade

Read these as integration checks. Check the branch contents before assuming an
optional feature is part of a release.

| Feature branch prefix      | Behavior to check in the combined app                                                                                                                                                                                   |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `working-shelf-slots`      | Run a pinned or grouped thread. It moves to Working and returns to its slot, with the other members still in place.                                                                                                     |
| `needs-input`              | In the standard sidebar, a thread waiting for the user appears once above Working. Resolve it and check its return position.                                                                                            |
| `spaces`                   | A project contributes all its threads. A group contributes only its members across hosts. Exercise filters after partitioning so hidden rows keep their return positions. Check older history as well as loaded counts. |
| `splits`                   | Split, expand and restore a pane. A project-folder drop should move a thread without offering a split. A pop-out's panel should leave the main route alone.                                                             |
| `home`                     | Home opens without starting an agent. With a briefing configured, check the previous report during a refresh and the link to the source thread.                                                                         |
| `project-views` (optional) | In Issues, check project access, retry, account changes and switching back to the standard tracker list. Keep credentials out of storage and logs.                                                                      |

For versions with **Unspaced**, check that even an open thread stays out while
another Space claims its project or group. Removing that claim should bring it back
if no other claim remains. Verify that both the fixed header and the list switch
Spaces without navigating history at either end. Check history separately in chat.
A simulated wheel event cannot verify a physical trackpad's momentum.

## Live preview or local build

From the trusted checkout root, run `vp run dev:web` for a local preview or
`vp run dev:web --share` for [a trusted tailnet](../docs/user/custom-frontends.md#connect-over-tailscale-or-a-lan).
Use the printed local URL or shared HTTPS origin in **View → Use Custom Frontend…**.
For remote use, compare the desktop fingerprint with Vite's terminal before trusting
the checkout. The URL serves live edits with desktop permissions. Leave the desktop's
backend settings alone. No second T3 server is needed.

For a watched build folder, run `vp build --watch` in `apps/web` and select the
resulting `dist` on the desktop host. This reloads the window when the build changes.
A folder copied to another machine only changes when a new build is copied there.
Return to a known compatible folder before ending a preview, or choose
**View → Restore Bundled Frontend** for the stock app.

## Assemble and verify a release

1. Keep the previous branches. Start each new feature branch at the exact target tag.
   Stack Needs Input on Working. Bring the separate features and fork tools into
   the new combined branch. Install the pinned dependencies in each working checkout.
2. If merging Spaces into Needs Input stops at the known sidebar conflict, inspect
   it first. Run `fork/resolve-spaces-needs-input.py` from the integration
   root only for matching hunks. Review the diff, especially the older-history guard.
   Resolve changed shapes manually. A clean merge still needs behavior checks.
3. Run focused tests as you edit. For release verification, run `fork/check.sh`
   from the combined checkout. It checks web and client-runtime code, runs both suites,
   builds the web client and looks for the nightly version. Inspect its logs and verify
   the exact source tree and required features before staging. Keep any translation
   catalog exceptions explicit in the release evidence.
4. After review and release approval, `fork/stage.sh` takes an SSH host and
   numeric nightly suffix. It copies the existing `apps/web/dist` to a new
   `~/t3-frontends/custom-<nightly>` directory, writes build metadata and checks
   the copy. It refuses an existing destination. It neither builds nor switches the app.
5. Select the matching folder in the desktop and verify the expected features. Preserve
   the previous compatible folder for recovery. Keep machine names, active deployment
   records and private project configuration outside this public repository.
