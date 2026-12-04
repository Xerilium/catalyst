# Design Decisions: Reactor App

## Electron wraps the app

- **Decision**: The desktop shell is Electron.
- **Date**: 2026-12-03
- **Why**: Electron ships packaging, an update flow, and test tooling in one toolchain, and Genesis is web UI that Electron renders with no adapter.
- **Rejected**: Tauri. It is smaller but adds a Rust toolchain and a second webview model.
- **Evidence**: [Electron documentation](https://www.electronjs.org/docs/latest/); [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

## The page reads GitHub through a local host, not from the window

- **Decision**: A loopback HTTP host holds the GitHub token and the window only gets the list.
- **Date**: 2026-12-03
- **Why**: The token never reaches the UI. The page then has one data path, whatever shell shows it.
- **Rejected**: IPC from the Electron main process to the window. It would tie the page to Electron and give any other shell no data path.
- **Evidence**: Owner requirement that no token reaches the UI, quoted in the Why line.

## The window is the app; the dock badge reads its title

- **Decision**: v1 opens one window with `pnpm start`. It has no installer or dock icon packaging. The shell shows the number in the window title `Reactor (n)` as the dock badge.
- **Date**: 2026-12-03
- **Why**: The page already puts the count in the title, so the shell needs no second data call and the bridge stays at one call, `open(url)`. Packaging waits for a later slice.
- **Rejected**: A badge call on the bridge, and a packaged dock app now. Each adds a surface the first slice does not need.
- **Evidence**: [Electron `app.setBadgeCount`](https://www.electronjs.org/docs/latest/api/app#appsetbadgecountcount-linux-macos).

## Sign-in uses the existing `gh` session

- **Decision**: v1 reads `GITHUB_TOKEN`, then `gh auth token`. A missing token shows the library's message with a retry button.
- **Date**: 2026-12-03
- **Why**: An in-app sign-in button needs a device flow, which needs a registered OAuth app that nobody has decided on.
- **Rejected**: An in-app device flow.
- **Evidence**: [GitHub device flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow).

## Scenarios follow what the owner needs, not the process split

- **Decision**: Scenarios are open Reactor in a window, see a fresh queue without waiting, and keep my token private.
- **Date**: 2026-12-03
- **Why**: The host and the shell serve one goal each. Token rules sat in three groups before and now sit in one.
- **Rejected**: Host and shell as scenarios. They are parts, not goals. A "run in a browser" scenario was developer plumbing, so it moved to follow-ups.
- **Evidence**: `feature-context` spec, `FR:spec.scenarios.coverage`.

## The first paint comes from the saved queue; events carry the refresh

- **Decision**: The host answers from the last good queue, saved to the Catalyst folder, and refreshes behind it once it is older than 60 seconds. A change event tells the page to re-read.
- **Date**: 2026-12-03
- **Why**: A cold read takes tens of seconds, and the owner opens the app to act. The saved queue paints at once, and the event swaps in the fresh one without a poll loop. One 60 second clock decides when the queue is old.
- **Rejected**: Polling `/api/queue`. It repeats reads the host already caches.
- **Evidence**: Owner requirement to never wait on GitHub, quoted in the Why line.

## The page loads fonts from the host or `data:`

- **Decision**: The page policy is `default-src 'self'; font-src 'self' data:`.
- **Date**: 2026-12-03
- **Why**: The build inlines small fonts as `data:` URLs, and `default-src 'self'` alone blocked them with a console error.
- **Rejected**: Serving every font as a separate file. It changes the build for no gain, and a `data:` font cannot run code.
- **Evidence**: [MDN `font-src`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy/font-src).

## Apps live in `apps/`, shared libraries in `packages/`

- **Decision**: Reactor lives in `apps/reactor`. `packages/queue` and `packages/ui` stay shared libraries. The pnpm workspace file sits at the repo root and installs with a filter that leaves out the root npm project.
- **Date**: 2026-12-03
- **Why**: More apps will follow, and a workspace root must sit above every app and library it links.
- **Rejected**: A workspace file under `packages/`. It cannot reach `apps/`, and pnpm run from an app would not find it.
- **Evidence**: [pnpm workspaces](https://pnpm.io/workspaces); [PR 353](https://github.com/Xerilium/catalyst/pull/353) review.

## Follow-ups left out of the first slice

- **Decision**: These wait for a later slice: a packaged dock app, a browser-only run (`pnpm dev`), a queue file that replaces GitHub for demos, an in-app sign-in, and the `/api/progress` feed.
- **Date**: 2026-12-03
- **Why**: The MVP opens a window and reads the owner's own session.
- **Rejected**: Keeping the web shell as a P2 scenario. It served developers, not the owner.
- **Evidence**: [PR 353](https://github.com/Xerilium/catalyst/pull/353) review items 8, 9, and 10.
