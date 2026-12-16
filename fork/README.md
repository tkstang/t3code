# Fork tools

Scripts for this fork's combined web build. Nothing here ships in the app.

- `resolve-spaces-needs-input.py`: settles the one `Sidebar.tsx` conflict when the Spaces branch merges onto the Needs Input branch.
- `check.sh`: format, lint, types, client-runtime and web tests, and the web build.
- `stage.sh <ssh-host> <nightly>`: copies the build to `~/t3-frontends/custom-<nightly>` on the host and checks it, after `check-build.sh` passes. It refuses a folder that already exists.
- `check-build.sh <nightly>`: confirms every feature in `features.tsv` is merged into HEAD as `tkstang/<feature>-<nightly>` and that the web build contains the feature's marker string and is newer than HEAD.
- `dry-run.sh <new-tag> [<old-nightly>]`: trial-merges each feature branch and the combined branch onto a new nightly tag with `git merge-tree`, changing nothing. It names the first feature that conflicts, lists the files, and prints the "Ports" notes of the conflicting features' docs.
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
