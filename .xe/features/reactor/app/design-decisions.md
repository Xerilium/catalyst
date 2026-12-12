# Design Decisions: Reactor App

## Electron wraps the app

- **Decision**: The desktop shell is Electron.
- **Date**: 2026-12-03
- **Why**: Electron ships packaging, an update flow, and test tooling in one toolchain, and Genesis is web UI that Electron renders with no adapter.
- **Rejected**: Tauri. It is smaller but adds a Rust toolchain and a second webview model.
- **Evidence**: [Electron documentation](https://www.electronjs.org/docs/latest/); [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

## Customers get an installer; `pnpm start` is for developers

- **Decision**: Customers install Reactor from a signed installer per platform (`FR:install`). A developer run from a checkout is a local test tool and has no requirement.
- **Date**: 2026-12-06
- **Why**: Customers will not clone a repo or install a package manager. The installer is the real way to use the app.
- **Rejected**: A `pnpm reactor` script as a requirement. It only helps developers on a checkout.
- **Evidence**: [PR 353](https://github.com/Xerilium/catalyst/pull/353) review.

## The dock badge reads the window title

- **Decision**: The shell shows the number in the window title `Reactor (n)` as the dock badge.
- **Date**: 2026-12-03
- **Why**: The page already puts the count in the title, so the shell needs no second data call and the bridge stays at one call, `open(url)`.
- **Rejected**: A badge call on the bridge. It adds a surface the page does not need.
- **Evidence**: [Electron `app.setBadgeCount`](https://www.electronjs.org/docs/latest/api/app#appsetbadgecountcount-linux-macos).

## Scenarios are what the owner does with the app

- **Decision**: Scenarios are install Reactor and host Reactor in a window. The queue feed, the GitHub connection, actions, and each page are their own features.
- **Date**: 2026-12-06
- **Why**: A scenario of the app is something the owner does with the app. Cache, token, and rate-limit rules belong to the service that owns them.
- **Rejected**: Keeping the feed and the token rules here. They are not app behavior.
- **Evidence**: `feature-context` spec, `FR:spec.scenarios.coverage`; [PR 353](https://github.com/Xerilium/catalyst/pull/353) review.

## The page loads fonts from the host or `data:`

- **Decision**: The page policy is `default-src 'self'; font-src 'self' data:`.
- **Date**: 2026-12-03
- **Why**: The build inlines small fonts as `data:` URLs, and `default-src 'self'` alone blocked them with a console error.
- **Rejected**: Serving every font as a separate file. It changes the build for no gain, and a `data:` font cannot run code.
- **Evidence**: [MDN `font-src`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy/font-src).
