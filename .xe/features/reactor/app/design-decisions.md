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

## The pane menu is native, and a 404 means sign in

- **Decision**: The pane's three-dot menu opens as a native menu from the shell, so the pane view stays visible. The shell converts page pixels with the page zoom, and the page re-sends bounds each frame while the pane shows. A PR address that answers 404 with no GitHub sign-in cookie shows a sign-in state in place of the view.
- **Date**: 2026-12-15
- **Why**: A native view paints above page HTML, so a page menu had to hide the view. Zoom scaled the page's pixel rectangle, so the view floated off its slot.
- **Rejected**: Hiding the view for each page menu, and a one-line notice over a bare GitHub 404 page.
- **Evidence**: Owner feedback of 2026-12-15.

## Catalyst updates come from an automated pull request, with no AI

- **Decision**: Reactor detects which repos run an old Catalyst and says so in Settings. It does not change a repo. The update itself is design only: a scheduled workflow or a Dependabot or Renovate rule bumps `@xerilium/catalyst` in the repo's `package.json` and lock file in a pull request, and one workflow step runs `npx catalyst init` on that branch, so files the package generates (commands, standards, workflows) refresh in the same pull request. A person reviews and merges it like any other.
- **Date**: 2026-12-17
- **Why**: Catalyst already ships as an npm package, and `catalyst init` is safe to run again (`FR:cli-init/init.idempotent`). No Catalyst command upgrades a repo, so a bot pull request needs no new mechanism. Reactor's version read (`FR:host.catalyst`) and the Settings callout tell the owner which repos still wait for that pull request.
- **Rejected**: An AI agent that edits each repo (slow, costly, and needs review for a version bump), and Reactor writing to repos (its writer may only approve and label).
- **Evidence**: `.xe/features/cli-init/spec.md`, `.github/dependabot.yml` of this repo, and the `@xerilium/catalyst` entry in a Catalyst repo's `package.json`.
- **Open**: The repo has no Dependabot or Renovate template to hand out. A template and an `init` step would be a Catalyst change, not a Reactor change.

## Reactor updates itself through the shell, and Settings only says when

- **Decision**: The shell already checks GitHub releases of `Xerilium/catalyst` through `electron-updater` at start, and asks before it downloads and before it restarts (`FR:install.update`). The host reads the same release (`FR:install.update.check`) so Settings can say `Reactor {version} is available` in a browser too. No new download path.
- **Date**: 2026-12-17
- **Why**: The updater and the release feed exist (`apps/reactor/electron/main.ts`, `electron/release.ts`). A second path would split what the owner sees.
- **Rejected**: A Settings button that starts the download, which needs a new bridge call for one extra click.
- **Evidence**: `apps/reactor/electron/update.ts` and `release.ts`.
