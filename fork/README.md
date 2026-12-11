# Fork tools

Scripts for this fork's combined web build. Nothing here ships in the app.

- `resolve-spaces-needs-input.py`: settles the one `Sidebar.tsx` conflict when the Spaces branch merges onto the Needs Input branch.
- `check.sh`: format, lint, types, client-runtime and web tests, and the web build.
- `stage.sh <ssh-host> <nightly>`: copies the build to `~/t3-frontends/custom-<nightly>` on the host and checks it. It refuses a folder that already exists.
