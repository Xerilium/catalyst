# Reactor dev notes

## Pane cover check in real Electron

A native pane view paints above the page, so a menu over the pane needs the cover (`FR:reactor/app/pane.cover`). jsdom cannot see this. Two throwaway harnesses run in real Electron with a temp user folder and no network:

- `node_modules/.bin/electron tests-electron/cover-harness.cjs` shows that a visible view paints over a menu and that hiding it brings the menu back.
- `node_modules/.bin/electron tests-electron/pane-cover-harness.cjs` runs the real `createPane`, serves the pane page from memory, and checks the menu pixels after `cover on` and the view after `cover off`.

Both take a screen capture of their window, so the app that runs them needs Screen Recording permission. They never touch the real app or its data. Run them from `apps/reactor`. A `SIGSEGV` line after the result is the exit of Electron and does not fail the check.

## Cover check with the real renderer

`tests-electron/app-cover-harness.cjs` loads the build of this tree from the mock web shell into a window with the real preload and the real `createPane`, opens a PR, opens every menu of the pane toolbar, and fails if the pane view paints over a menu. Start the shell on a free port with a temp folder, then pass its address:

```
cd apps/reactor
REACTOR_MOCK_RUNNER=1 REACTOR_DIR=$(mktemp -d) PORT=5399 GENESIS_DIR=<genesis checkout> pnpm dev
node_modules/.bin/electron tests-electron/app-cover-harness.cjs 'http://127.0.0.1:5399/?k=<key from the shell output>'
```

The shell reads the board as the mock web shell does; the pane itself never leaves the machine. Its first run found the bug where a cover that arrived before the view existed was forgotten.

## End-to-end smoke of the built app

One run drives the BUILT app in real Electron with fakes only: a GitHub on `127.0.0.1`, a `claude` that starts no agent, PR pages answered from memory, a temp `HOME` and a temp `userData`. It never reads the data of the owner and never reaches the network. The instance lock follows `userData`, so a running copy of Reactor is not touched.

```sh
pnpm test:e2e                                   # builds, then runs every check twice (host in the main process, then in its own process)
node_modules/.bin/electron tests-electron/e2e/run.cjs --only=start,pane,chat   # one run of chosen checks, after pnpm build
REACTOR_HOST=isolated node_modules/.bin/electron tests-electron/e2e/run.cjs --only=stall,quit
```

Checks: `start` (window and board from the fixture), `buttons` (no Approve on an own PR, no Autopilot or Loop on the PR of another person, read from the real row menus), `pane` (the pane loads a fixture page, has a size, and shows pixels), `chat` (history from a fixture transcript), `overlay` (every kind of overlay over the pane, light and dark), `stall` (loop gap of the main process under load, under 100 ms at p99), `quit` (7 live sessions, quit under 3 s, status lines, sessions still alive), `identity` (the wrapper of a package manager and a symlink, on real files).

Each check prints `PASS`, `FAIL`, or `SKIP` with the cause. The run exits with 1 when any check fails.

Needs, on macOS:
- A display and a window on screen. Keep the window in front: the run sends real mouse events.
- Screen Recording permission for the app that starts the run (Terminal, your editor, or Claude). `overlay` and the pixel proof of `pane` use `screencapture`. With no permission those checks report `SKIP`.
- No Accessibility permission is needed.

Limits: the overlay pixel check can only see an overlay where it lies over the pane by layout; the row menu, confirm popover, toast, and flyout lie beside it, so for those the run asserts the cover command of the shell (`pane.cover.cmd`) instead. The pane toolbar shows no Fluent tooltip, so the tooltip is not checked. Windows and Linux are not covered (`screencapture` is macOS only).
