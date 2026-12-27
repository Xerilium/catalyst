# Reactor dev notes

## Pane cover check in real Electron

A native pane view paints above the page, so a menu over the pane needs the cover (`FR:reactor/app/pane.cover`). jsdom cannot see this. Two throwaway harnesses run in real Electron with a temp user folder and no network:

- `node_modules/.bin/electron tests-electron/cover-harness.cjs` shows that a visible view paints over a menu and that hiding it brings the menu back.
- `node_modules/.bin/electron tests-electron/pane-cover-harness.cjs` runs the real `createPane`, serves the pane page from memory, and checks the menu pixels after `cover on` and the view after `cover off`.

Both take a screen capture of their window, so the app that runs them needs Screen Recording permission. They never touch the real app or its data. Run them from `apps/reactor`. A `SIGSEGV` line after the result is the exit of Electron and does not fail the check.
