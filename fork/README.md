# Fork tools

Scripts for this fork's combined web build. Nothing here ships in the app.

- `resolve-spaces-needs-input.py`: settles the one `Sidebar.tsx` conflict when the Spaces branch merges onto the Needs Input branch.
- `check.sh`: format, lint, types, client-runtime and web tests, and the web build.
- `stage.sh <ssh-host> <nightly>`: copies the build to `~/t3-frontends/custom-<nightly>` on the host and checks it. It refuses a folder that already exists.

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
