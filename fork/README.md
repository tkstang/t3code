# Fork tools

Scripts for this fork's combined web build. Nothing here ships in the app.

- `resolve-spaces-needs-input.py`: settles the one `Sidebar.tsx` conflict when the Spaces branch merges onto the Needs Input branch.
- `check.sh`: format, lint, types, client-runtime and web tests, and the web build.
- `stage.sh <ssh-host> <nightly>`: copies the build to `~/Code/t3-frontends/custom-<nightly>` on the host and checks it, after `check-build.sh` passes. It refuses a folder that already exists, and afterwards keeps only the builds for the three newest nightlies and the newest backup.
- `check-build.sh <nightly>`: confirms every feature in `features.tsv` is merged into HEAD as `tkstang/<feature>-<nightly>` and that the web build contains the feature's marker string and is newer than HEAD.
- `dry-run.sh <new-tag> [<old-nightly>]`: trial-merges each feature branch and the combined branch onto a new nightly tag with `git merge-tree`, changing nothing. It names the first feature that conflicts, lists the files, and prints the "Ports" notes of the conflicting features' docs.
- `port.sh <old-nightly> <new-tag> all|plan|pick|merge`: moves each feature to a new nightly in `features.tsv` order, cherry-picking its own commits onto the new tag, onto the feature it was built on, or onto the new combined branch, then merging it into the combined branch. It stops on a conflict; the script's header says how to resume.
- `features.tsv`: the features in assembly order, with each one's build marker.

When moving to a new nightly, turn on `git config rerere.enabled true` so identical conflict resolutions replay. For a conflict that needed judgment, add a dated line under "## Ports" in that feature's doc: the file, what upstream changed, and how the fork's change was kept.

Feature docs live in `fork/features/`:

| Feature                                       | Doc                                                       |
| --------------------------------------------- | --------------------------------------------------------- |
| Spaces and the automation filter              | [spaces.md](features/spaces.md)                           |
| Sidebar attention, hidden threads and filters | [sidebar-attention.md](features/sidebar-attention.md)     |
| Needs Input                                   | [needs-input.md](features/needs-input.md)                 |
| Working shelf slots                           | [working-shelf-slots.md](features/working-shelf-slots.md) |
| Home                                          | [home.md](features/home.md)                               |
| Split panes                                   | [splits.md](features/splits.md)                           |
| New-thread picker                             | [new-thread-picker.md](features/new-thread-picker.md)     |
| Space windows                                 | [space-window.md](features/space-window.md)               |
| Voice mode                                    | [voice.md](features/voice.md)                             |
