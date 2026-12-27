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
