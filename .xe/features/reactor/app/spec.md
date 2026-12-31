---
id: reactor/app
title: Reactor App
description: Desktop app that hosts the Reactor pages in one locked-down window and installs on macOS, Windows, and Linux.
dependencies:
  - reactor/actions
  - reactor/board-page
  - reactor/github-connection
  - reactor/queue-feed
  - reactor/sweep-driver
  - repo-labels
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor App

## Purpose

Give the owner one installed app that hosts every Reactor page and answers "what must I do now" on first open.

## Scenarios

### FR:install: Install Reactor on my computer

Project Maintainer needs to install Reactor like any desktop app so that they never need a terminal, a checkout, or a developer toolchain to use it.

- **FR:install.@installer** (P1): Interface: one installer per platform
  - **FR:install.@installer.mac** (P1): macOS disk image
  - **FR:install.@installer.windows** (P1): Windows installer
  - **FR:install.@installer.linux** (P2): Linux package
- **FR:install.signed** (P1): Installer MUST be signed for its platform
- **FR:install.start** (P1): Installed app MUST start from the platform's usual launcher
- **FR:install.update** (P2): App MUST offer to update itself when a newer version exists
  - **FR:install.update.restart** (P1): `Restart now` MUST pass the quit check before any window closes
  - **FR:install.update.feed** (P2): Shell MUST NOT run its own update check until Reactor has a release feed apart from the Catalyst CLI releases
    - The shell logs why it skipped the check
    - Reactor releases MUST use the tag prefix `reactor-v`, so they never take a CLI tag
  - **FR:install.update.check** (P2): Host MUST read the latest release of the Catalyst repository on GitHub and tell the page when it is newer than the running version, so Settings can say so; the shell's own updater offers the download and the restart. It MUST read nothing and say nothing while there is no release feed (`FR:install.update.feed`)
- **FR:install.fuses** (P1): Installed app MUST set the Electron fuses that turn off running as plain Node, `NODE_OPTIONS`, and the inspect flags, check its app archive, load only from it, and encrypt its cookies
- **FR:install.standalone** (P1): Installed app MUST run with no checkout, package manager, or Node install on the computer

### FR:host: Host Reactor in a window

Project Maintainer needs one window that hosts the Reactor pages so that the queue appears and the count shows on the dock.

- **FR:host.window.start** (P1): Shell MUST show a plain starting page in the window at once, MUST load the host address again after a first load that fails, with a wait between tries, and MUST end on a plain page with a way to try again, never a blank window and never a quit
- **FR:host.window.recover** (P1): Shell MUST load the board again after its page process dies, with the pane hidden, and MUST show the plain failed page after repeated deaths.
- **FR:host.port** (P1): Shell MUST keep the port of its last start in its user data folder and ask the host to use it again, so the page keeps its address and its saved state; while that port is taken, the host MUST use a free one
- **FR:host.window** (P1): Shell MUST open one window on the board page, served by its own host
  > - @req FR:reactor/board-page/open.@page
  > - @req FR:reactor/queue-feed/fresh.@http
- **FR:host.config** (P1): Shell MUST give the host its own folder as the start of the one-time policy file import (`FR:reactor/queue-feed/fresh.config.import`)
  > - @req FR:reactor/queue-feed/fresh.config
- **FR:host.genesis** (P1): Window MUST load the Genesis values, config, and i18n before it mounts the page
  - **FR:host.genesis.theme** (P1): Window MUST read the `ui.theme` setting from the address query, then the app default
- **FR:host.path** (P1): Shell MUST add the PATH of the owner's login shell before the host starts, else the usual tool folders, so an app started from the Dock, Finder, or Start menu finds `gh`, `claude`, `git`, and `npx`
  - **FR:host.path.log** (P3): Shell MUST log where the PATH came from, and never its value
- **FR:host.launch** (P1): Host MUST start each tool through one launcher that finds the command on the PATH, with the Windows command extensions, and quotes each argument, so a `.cmd` command starts and no argument splits or runs as a command
  - **FR:host.launch.text** (P2): Host MUST pass long text, such as a pull request body, in a file and never as an argument
- **FR:host.isolated** (P2): With `REACTOR_HOST=isolated`, Shell MUST run the host in its own process with the same page, bridge, and routes, and MUST leave it off by default; the host process MUST get the access secret over its message line, never in its arguments, environment, or log; Shell MUST start the host again once on the same address after a stop that no quit asked for, note it in History, and leave it after a second stop within a minute; a quit MUST flush the host state, never wait on a silent host, and never end a session
- **FR:host.awake** (P1): Shell MUST keep the computer from idle sleep while Auto-sweep is on and not paused, on power or on battery, on macOS and Windows, and MUST let the screen turn off
  - **FR:host.awake.release** (P1): Shell MUST let the computer sleep when Auto-sweep goes off or paused
- **FR:host.single** (P2): Shell MUST open at most one window per user session
- **FR:native.boot** (P1): Host MUST start with its real parts, with no start-up order failure
- **FR:host.bridge** (P1): Shell MUST give the page a bridge with these calls: `open(url)`, `pane`, and `onPane`
  - **FR:host.bridge.open** (P1): `open(url)` MUST load a `https://github.com/` address in the PR pane
  - **FR:host.bridge.external** (P1): `open(url, { external: true })` MUST open a `https://github.com/` address in the default browser
  - **FR:host.bridge.agent** (P2): `open(url)` MUST open a `claude://` address in its handler app
  - **FR:host.bridge.pane** (P1): `pane(command)` MUST accept `back`, `forward`, `reload`, `stop`, `close`, `bounds`, `focus`, `zoom`, `find`, `allow`, `clear`, `signin`, and `menu`
  - **FR:host.bridge.state** (P1): `onPane(listener)` MUST send the pane's address, title, loading flag, history flags, and notice
  - **FR:host.bridge.confirm** (P2): `confirm(options)` MUST ask the owner in a native sheet on the window, and resolve true only when the owner confirms
  - **FR:host.version** (P3): Host MUST give the page the Reactor version, in a browser and in the shell, for the About card
    - Reactor ships with the Catalyst suite, so this is the version of the repo root package
  - **FR:host.bridge.theme** (P3): `setTheme(mode)` MUST set the system theme of the window to `system`, `light`, or `dark`
- **FR:host.autopilot** (P2): Host MUST answer which of the named repos do not have the Autopilot label, from the cache of `FR:reactor/github-connection/read.autopilot`
  > - @req FR:reactor/board-page/settings.health.autopilot
  > - @req FR:reactor/github-connection/read.autopilot
  - **FR:host.autopilot.@http** (P2): Interface: `GET /api/autopilot?repos=a/b,c/d` returns `{ missing }`, the repos without the label; `POST /api/autopilot` takes `{ repo }` and returns the label it created
- **FR:host.autopilot.enable** (P2): Host MUST create the Autopilot label in a repo with one scripted GitHub REST call `POST /repos/{repo}/labels`, with no AI, only on a request the owner confirmed in the page
  - The label takes its name from `queue.label.autopilot`, and its color and description from the label catalog
  > - @req FR:repo-labels/catalog.autopilot
  > - @req FR:reactor/board-page/settings.health.autopilot
  - **FR:host.autopilot.enable.exists** (P3): Host MUST count a label that already exists as a success
  - **FR:host.autopilot.enable.fresh** (P2): After success, Host MUST mark the repo as having the label and rebuild the list, so the board offers Autopilot there at once
- **FR:host.state** (P1): Host MUST give the page a way to save its page state, through the same `state` call that reads it
  > - @req FR:reactor/board-page/keep.save
- **FR:host.badge** (P2): Shell MUST show the number in the window title `Reactor (n need you)` as the dock badge
  - **FR:host.badge.zero** (P2): Shell MUST show no badge for zero
  > - @req FR:reactor/board-page/open.brand.window
- **FR:host.isolation** (P1): Window MUST run locked down
  - **FR:host.isolation.context** (P1): Window MUST turn context isolation on
  - **FR:host.isolation.node** (P1): Window MUST turn Node integration off
  - **FR:host.isolation.sandbox** (P1): Window MUST turn the sandbox on
  - **FR:host.isolation.permission** (P1): Window MUST grant the page of its own origin the sanitized clipboard write, in both the permission check and the permission request of Electron (a Copy button asks through the request), and MUST refuse every other permission
- **FR:host.navigate** (P1): Window MUST refuse navigation away from the host address
  - **FR:host.navigate.popup** (P1): Window MUST deny every new window
- **FR:host.name** (P2): Shell MUST name the app `Reactor` in the window title, the menu, the installer, and the launcher
  - **FR:host.name.dev** (P2): Shell MUST name the app `Reactor` before it builds the menu, so the menu and About panel read `Reactor` and not `Electron`
  - **FR:host.name.dev.bundle** (P2): The macOS dev launcher MUST run a copy of the Electron bundle named `Reactor`, with the Reactor icon, kept under `node_modules/.cache`, so the menu bar, the Dock, Activity Monitor, and `ps` read `Reactor`; it MUST NOT change the installed Electron
- **FR:host.icon** (P2): Shell MUST show the Reactor icon, and never the Electron icon, in the Dock or task bar, the window, the About panel, and the installer
- **FR:host.csp** (P2): Host MUST serve the page with a content policy
  - **FR:host.csp.own** (P2): Policy MUST allow the host's own files
  - **FR:host.csp.fonts** (P2): Policy MUST allow `data:` fonts
  - **FR:host.csp.styles** (P2): Policy MUST allow inline styles
    - Fluent UI sets inline styles on its controls.
  - **FR:host.csp.scripts** (P2): Policy MUST NOT allow inline scripts or `eval`
  - **FR:host.csp.other** (P2): Policy MUST NOT allow any other source

- **FR:host.catalyst** (P2): Host MUST answer, for each repo the board reads, whether it is a Catalyst repo (it has `.xe/config/catalyst.json`) and the Catalyst version it has installed, and the version to compare against, over `GET /api/catalyst`
  > - @req FR:reactor/board-page/settings.catalyst
  - **FR:host.catalyst.latest** (P1): Host MUST take that version from the `latest` tag of `@xerilium/catalyst` in the npm registry, the version an upgrade can install, and MUST NOT take it from a GitHub release that the registry does not have yet; it MUST ignore the running version of Reactor when it ends in `-dev`; with no registry answer it MUST answer none, so no repo is flagged
  - **FR:host.catalyst.version** (P2): Host MUST read the installed version from the `@xerilium/catalyst` entry of the repo's `package-lock.json`, else `pnpm-lock.yaml`, else the lower bound of its `package.json` range, through the GitHub contents API, and answer none when no file names it
  - **FR:host.catalyst.cache** (P3): Host MUST keep each repo's answer for 10 minutes and read at most 4 repos at once
  - **FR:host.catalyst.private** (P1): Host MUST read only; no token or file body leaves the host
  - **FR:host.catalyst.install** (P1): For a repo that is not a Catalyst repo, Host MUST also answer its install state from one GraphQL call
    - `installBranch` when the install branch (`FR:host.install.branch`) is on GitHub
    - `installPr` `{number, url, state}` for the newest PR whose head is that branch or whose title is the install title, open first, with its state when merged or closed
    - **FR:host.catalyst.install.budget** (P1): While less than 10% of the GraphQL quota remains (`FR:reactor/github-connection/poll.budget.guard`), Host MUST NOT read the install state and MUST answer `installUnknown: true` in its place
  - **FR:host.catalyst.upgrade** (P1): For a Catalyst repo with a version below `current`, Host MUST also answer its upgrade state from one GraphQL call, as for the install state
    - `upgradeBranch` when the branch `chore/upgrade-catalyst-{version}` is on GitHub
    - `upgradePr` `{number, url, state}` for the newest PR whose head is that branch or whose title is the upgrade title, open first
    - Host MUST NOT read the state of a repo at or above `current`
    - Host MUST answer `upgradeUnknown: true` while the quota is low (`FR:host.catalyst.install.budget`)
  - **FR:host.catalyst.refresh** (P1): `POST /api/catalyst/refresh` with a repo MUST drop the kept answer of that repo, read it again, and answer it as `GET /api/catalyst` does
    - An open install PR MUST be read into the board as one PR (`FR:host.install.refresh`), with `key` and `listed`
- **FR:host.commands** (P2): Host MUST list the commands and skills the owner has over `GET /api/commands`, each with its source and its platform, from every agent platform it finds, by folder and file names only, and MUST NOT read a file body
  > - @req FR:reactor/board-page/settings.commands.suggest
  - **FR:host.commands.platform** (P2): Host MUST find each platform (Claude Code, Cursor, Codex, GitHub Copilot) by its folder in the home folder or in a repo clone, list only the platforms it finds, and answer for each whether Reactor can run it yet, with the reason when it cannot
  - **FR:host.commands.others** (P2): The Cursor provider MUST list `.cursor/commands`; the Codex provider MUST list the prompts in `prompts` of `CODEX_HOME` (default `~/.codex`) as `/prompts:{name}` and its `skills`; the GitHub Copilot provider MUST list `~/.copilot/skills` and, in a repo, `.github/prompts/*.prompt.md` and `.github/skills`
  - **FR:host.commands.claude** (P2): The Claude Code provider MUST list user commands and skills, the commands and skills of each plugin that the user settings enable, and the Claude Code built-in commands
    - User commands and skills come from `.claude/commands` and `.claude/skills` in the user's home folder (or `CLAUDE_CONFIG_DIR`)
    - Plugin commands and skills come from the install path that `plugins/installed_plugins.json` names
    - A disabled plugin MUST NOT show
  - **FR:host.commands.repo** (P2): For each repo the page names, Host MUST find a local clone, and list the repo's own `.claude/commands` and `.claude/skills` and the plugins its `.claude/settings.json` enables
    - Host looks first in the `queue.checkouts` folder, then in the common code folders of the home folder, and only where the clone's `origin` remote is that repo
    - Host answers the clone path, or no path when none is found
- **FR:host.install** (P2): Host MUST install Catalyst in a repo over `POST /api/catalyst/install` with no AI, and answer the number and link of the pull request it opens
    - It clones the repo to a temp folder, installs the `@xerilium/catalyst` package, and runs `catalyst init` from the copy in the clone with no download (`FR:reactor/sweep-driver/status.deps`)
    - It commits what init changed, pushes a branch, opens the pull request, and removes the temp folder
  > - @req FR:reactor/board-page/settings.commands.repos.install
  > - @req FR:reactor/sweep-driver/status.deps
  - **FR:host.install.ignore** (P1): Host MUST NOT commit `node_modules`, `.git`, or build output: it MUST add them to the clone's local `.git/info/exclude` before it stages, add `node_modules/` to the repo's `.gitignore` when no rule ignores it, and refuse to commit when a staged path is under `node_modules`
  - **FR:host.install.labels** (P2): Host MUST run `catalyst init` without GitHub access, then run the `sync-repo-labels` playbook in the clone with GitHub access when `labels` is on (the default)
    - Host MUST answer each label that failed with the reason
    - A label failure MUST NOT stop the pull request
  - **FR:host.install.inputs** (P2): Host MUST pass the inputs of `catalyst init` and refuse any other value
    - `platform`: any of `claude`, `cursor`, `copilot`, `other` (default `claude`)
    - `setup`: `auto` or `manual` (default `auto`)
    - `labels`: `true` or `false` (default `true`)
    - `pm`: `npm`, `pnpm`, `yarn`, or `bun`; else the tool of the repo's lock file, else npm
  - **FR:host.install.pm** (P2): Host MUST answer `GET /api/catalyst/pm?repo=owner/repo` with the package manager of the repo's lock file, else the one most used across a sample of the owner's repos, else `npm`, and where it came from (`repo`, `owner`, or `default`)
    - Host MUST read only lock file names through the GitHub contents API, keep each answer for 10 minutes, and send no file body or token out
    > - @req FR:reactor/board-page/settings.commands.repos.install.pm
  - **FR:host.install.root** (P1): Host MUST add Catalyst at the root of a workspace, and only of a workspace, with no root flag in a plain repo
    - A workspace has a `pnpm-workspace.yaml` file or a `workspaces` field in the root package
    - Host MUST try again with no flag when the tool says the flag needs a workspace: `pnpm add -D -w`, Yarn 1 `add -D -W`, and Yarn Berry with no flag
    - A failure that still names the workspace root MUST say so as its cause, and no message names a package manager
  - **FR:host.install.title** (P1): Host MUST title the commit and the pull request as a plain conventional commit with a capital first word after the colon: `feat(init): Install Catalyst`
  - **FR:host.install.token** (P2): Host MUST retry the package install once with `NODE_AUTH_TOKEN` set from `gh auth token` only when the registry denies the sign-in, and MUST run no package script in that retry
  - **FR:host.install.can** (P1): Host MUST answer `GET /api/catalyst/install` with whether `git`, `npx`, and `gh` run, and the reason when one does not
  - **FR:host.trailer** (P1): Each commit Host makes, for an install and an upgrade too, MUST end with exactly one Catalyst trailer line `Co-authored-by: Catalyst Reactor <catalyst-noreply@xerilium.com>`, in place of a `Catalyst AI` line with the same address
  - **FR:host.install.safe** (P1): Host MUST refuse a repo that already has `.xe/config/catalyst.json`, MUST clean up the temp folder on any failure, and MUST run no process or GitHub call in a test
  - **FR:host.install.branch** (P1): Before it clones, Host MUST look for the install branch on GitHub
    - With an open pull request from it, Host MUST answer 409 with that pull request and change nothing
    - With no open pull request, Host MUST answer 409 with the branch; then `branch: "reuse"` opens the pull request from it, and `branch: "new"` uses the branch name with the next free `-{n}` suffix
    > - @req FR:reactor/board-page/settings.pr.branch
  - **FR:host.install.refresh** (P1): Host MUST read the new or the open pull request into the board as one PR (`FR:reactor/actions/refresh.one`), wait for that read to end, and answer its `key`, number, link, and `listed` (whether its row is on the board)
    > - @req FR:reactor/actions/refresh.one
    - A read that fails, takes over 30 seconds, or leaves the PR off the board MUST answer `listed: false`
    - Page MUST then open the link in the pane as a plain page
  - **FR:host.install.error** (P1): Host MUST answer a failure with one short sentence that names the cause (`FR:reactor/sweep-driver/cause`) only when the output shows it
    - Otherwise it answers `Could not install Catalyst in {repo}.` or `Could not upgrade Catalyst in {repo}.` with `generic: true`, never a guessed cause and no package manager advice
    - The first error line of the output, redacted and short, goes apart as `details`
    - A version the registry does not have MUST say `Catalyst {version} is not published yet.`
    - A repo already at or above the version MUST answer the code `up-to-date`
- **FR:host.upgrade** (P2): Host MUST upgrade Catalyst in a repo over `POST /api/catalyst/upgrade` with no AI, and answer the number and link of the pull request it opens
    - It clones the repo to a temp folder, sets the `@xerilium/catalyst` package to the requested version, and runs `npx catalyst init --setup manual`
    - It commits what changed, pushes a branch, opens the pull request, and removes the temp folder
    - `GET /api/catalyst/upgrade` answers whether the tools run, as for an install, and `pm` works as for an install
  > - @req FR:reactor/board-page/settings.catalyst.upgrade
  - **FR:host.upgrade.options** (P2): `POST /api/catalyst/upgrade` MUST take `autopilot` (add the Autopilot label to the new PR) and `mode`: `reuse` opens a PR from the branch that is there, `reset` resets that branch to the default branch and then upgrades, and `new` starts a new branch
  - **FR:host.upgrade.check** (P2): `GET /api/catalyst/upgrade-check?repo=` MUST answer `{branch, pr?: {number, url, autopilot}, targetsLatest, version}` for the upgrade branch of a repo: whether it targets the latest release
  - **FR:host.upgrade.autopilot** (P2): `POST /api/catalyst/autopilot` with `{repo, number}` MUST add the Autopilot label to that upgrade PR
  - **FR:host.feedback** (P2): `POST /api/feedback` with `{title, body}` MUST create an issue in `Xerilium/catalyst` through `gh issue create`, with no label (the repo has no product or type label), and answer `{number, url}`; a failure MUST answer the reason in plain words
  - **FR:host.report.anonymize** (P1): Host MUST answer `POST /api/anonymize {text}` with `{text}` that has each home folder as `~`, each token and secret value hidden, each email as `[email]`, and each name of the signed-in person as `[user]`, keeping every line, so the Report bug form sends no personal detail
  - **FR:host.upgrade.progress** (P2): Host MUST answer `GET /api/catalyst/progress?repo=owner/repo` with `{repo, step, number?, note?, at?}`, where `step` is `idle`, `upgrading`, `autopilot` (while it adds the label), `done`, or `failed` (with the plain `note`), for an upgrade and for `POST /api/catalyst/autopilot`, so the page can show a spinner while it runs
  - **FR:host.upgrade.title** (P1): Host MUST title the commit and the pull request `chore(catalyst): Upgrade Catalyst to v{version}`
  - **FR:host.upgrade.safe** (P1): Host MUST refuse a repo with no `.xe/config/catalyst.json`, a version that is not `X.Y.Z`, and a repo whose installed version is at or above it (a `-dev` version compares by its base)
    - Host MUST keep the rules of `host.install.ignore`, `host.install.labels` (with no label sync), `host.install.safe`, `host.install.branch`, `host.install.refresh`, `host.trailer`, and `host.install.error`

### FR:native: Feel like a native app

Project Maintainer needs Reactor to look and act like the other apps on their computer so that it feels at home and they use it all day.

- **FR:native.titlebar** (P1): Shell MUST draw the window with the title bar of its platform
  - **FR:native.titlebar.mac** (P1): Shell MUST hide the macOS title bar with the traffic lights inset
  - **FR:native.titlebar.windows** (P1): Shell MUST use the Windows title bar overlay, colored from the theme
  - **FR:native.titlebar.drag** (P1): Page MUST make the top bar a drag region, and leave its controls clickable
  - **FR:native.titlebar.inset** (P2): Page MUST keep the top bar content clear of the window controls
  - **FR:native.titlebar.lights** (P1): Shell MUST tell the page whether the traffic lights show; the page MUST reserve a 78px inset at the start of the nav header, expanded or collapsed, so the nav toggle sits right of the lights on the same row and never under them, and MUST reserve the Windows controls inset at the end of the top bar
    > - @req FR:reactor/board-page/look.header.nav
  - **FR:native.titlebar.full** (P1): Shell MUST give the window one top bar across its full width, with the traffic lights or the Windows overlay inside it
    > - @req FR:reactor/board-page/look.header.panels
- **FR:native.window** (P1): Shell MUST open the window at 1280x820 or larger, never below 800x520, and restore the last bounds and maximized state
- **FR:native.menu** (P1): Shell MUST set a native menu bar with App (macOS only), File, Edit, View, Window, and Help menus
  - **FR:native.menu.settings** (P1): Shell MUST open Settings in the main window from the `Settings…` item, bound to `CommandOrControl+,`, and open no second window
  - **FR:native.menu.edit** (P1): Edit menu MUST offer the standard cut, copy, paste, select all, undo, and redo roles
  - **FR:native.menu.view** (P2): View menu MUST offer Reload, Toggle developer tools, Refresh queue, Toggle pane, Toggle navigation, Expand or collapse navigation, Filter by scope, Zoom in, Zoom out, Actual size, and full screen
    > - @req FR:reactor/board-page/filter.scope.state.menu
  - **FR:native.menu.devtools** (P2): View menu MUST offer `Toggle developer tools` in every build
  - **FR:native.menu.help** (P3): Help menu MUST offer Keyboard shortcuts, which opens the cheat sheet
  - **FR:native.menu.help.role** (P2): Help menu MUST use the system `help` role, so macOS adds its menu search field
  - **FR:native.menu.help.links** (P2): Help menu MUST offer `Reactor on GitHub`, `Documentation`, and `Report an issue`, each opening in the default browser
- **FR:native.keys** (P1): Page MUST show `Cmd` on macOS and `Ctrl` on every other platform wherever it writes a shortcut
- **FR:native.font** (P2): Shell MUST set all text in the platform system font through the Genesis family values
- **FR:native.about** (P2): Shell MUST show the native About panel from the `About Reactor` item
  - **FR:native.about.content** (P2): Panel MUST show the Reactor icon, `Reactor`, the Reactor version, `Catalyst`, the line `Development in perpetual motion.`, and `© {year} Xerilium LLC`
- **FR:native.menu.windows** (P3): Shell MUST show the menu bar on Windows when the owner presses `Alt`
  - **FR:native.menu.windows.button** (P3): Page MUST offer a Menu button in the top bar on Windows, which opens the same menu under the button
- **FR:native.theme** (P2): Window MUST follow the system light or dark appearance when `ui.theme` is `auto`
- **FR:native.paths** (P2): Shell MUST build every path with `node:path`, with no fixed separator and no `~`

### FR:pane: Read a PR beside the board

Project Maintainer needs the PR to open beside the list, signed in to GitHub once, so that they read and decide without switching windows or losing their place.

- **FR:pane.@view** (P1): Interface: one browser pane docked to the right of the board, inside the same window
- **FR:pane.load** (P1): Shell MUST load a clicked PR address in the pane and open the pane when it is closed
  - **FR:pane.load.same** (P2): Shell MUST keep the history when the pane already shows the address
  - **FR:pane.load.history** (P1): Shell MUST add a new address to the pane history
- **FR:pane.external** (P1): Shell MUST open the address in the default browser on `Cmd`-click, `Ctrl`-click, middle-click, or the toolbar button
- **FR:pane.session** (P1): Pane MUST use its own persistent GitHub partition, apart from the board window
  - **FR:pane.session.keep** (P1): Pane MUST keep the GitHub sign-in across restarts
  - **FR:pane.session.clear** (P2): Pane menu MUST offer sign out, which clears the partition after a native confirmation
- ~~**FR:pane.toolbar**~~: [deprecated: FR:pane.toolbar.commands] Page showed a one-row pane toolbar, 36px high: Back, Forward, address chips, Open in default browser, and Menu
  - **FR:pane.toolbar.history** (P1): Back and Forward MUST be disabled when the history has no entry that way
  - **FR:pane.toolbar.address** (P1): The toolbar MUST show an editable address bar styled like the search box, with no magnifier, for the PR and Server tabs; while idle it MUST show the address without scheme, `www.`, or trailing slash, left-aligned, and Enter MUST go to the address typed (`{type: 'go', url}`).
    - **FR:pane.toolbar.address.focus** (P2): `Cmd`+L on macOS, and `Ctrl`+L or `Alt`+D elsewhere, MUST focus the address bar and select it, and focus MUST show the full address; Host MUST send these keys back to the page when the pane has focus, because the page cannot see keys inside the pane.
    - **FR:pane.address.pr** (P1): The `go` command MUST load an address on GitHub or on an allowed host on the PR tab, and an address on the origin of the server on the Server tab, and MUST refuse any other address with a blocked notice
  - **FR:pane.toolbar.commands** (P2): The toolbar MUST have two rows, and the address bar and the command bar MUST fill their row height with no corner radius
    - The first row, on the line of the top bar, holds the PR header (the address chips) at the start
    - At its end it holds icon-only Sweep and Autopilot commands (Autopilot only while the PR is not on Autopilot), the PR and Server tabs with the selected one in the brand fill, and the pane toggle
    - The second row holds Back, Forward, Reload, the address bar, Open in browser, and the menu
  - **FR:pane.test.details** (P2): With the Server tab present and a live test on the PR, the toolbar MUST show an icon-only Test details button after the tabs; hover MUST open and click MUST pin a wide, vertically scrolling flyout with the test steps and a bottom button, `Remove live test label` or, when the test is done, `Live test complete`, that removes the live label.
  - **FR:pane.toolbar.chip.look** (P2): Toolbar MUST show each address part as plain text with no container, fill or outline, underline it on hover, and show focus with a ring
  - **FR:pane.toolbar.chip** (P2): Toolbar MUST show the collection chip with the collection's icon, the repo chip with the repo's icon and name, and the PR chip with `#n`, a divider, and the title; each truncated text MUST show its full text as a tooltip
  - **FR:pane.toolbar.chip.act** (P2): Collection and repo chips MUST filter the board to that collection or repo, and the PR chip MUST copy the link
  - **FR:pane.toolbar.chip.other** (P2): Toolbar MUST show a chip with the host name for a page that is no PR
  - **FR:pane.toolbar.loading** (P2): Toolbar MUST show a loading bar under it while the pane loads
  - **FR:pane.toolbar.actions.order** (P2): The PR action menu of the pane header MUST sit left of the PR and Chat toggle; the toolbar MUST show Approve as its command on a PR of someone else, as it shows Autopilot on a PR of the owner, MUST NOT show Review, Loop, or Loop then Autopilot as buttons, and MUST keep Request changes in the menu, MUST NOT hold a Chat item (the toggle opens it), and MUST offer Autopilot, here and in the top bar, only for a PR that does not have it (`FR:reactor/board-page/act.autopilot.once`)
  - **FR:pane.toolbar.menu** (P2): Menu MUST offer Reload, Copy link, Open in browser, Find in page, Zoom in, Zoom out, Actual size, Allowed sign-in sites, and Sign out, with the shortcuts, and MUST show an icon on each item
  - **FR:pane.toolbar.menu.reload** (P1): Menu MUST hold Reload, and `Cmd`+R or `Ctrl`+R MUST reload the pane
  - **FR:pane.toolbar.menu.native** (P1): Menu MUST open as a native menu under its button, and the pane MUST stay visible while it is open
- **FR:pane.bounds** (P1): Shell MUST fill the pane area of the page exactly with the pane view, and follow every change of that area
  - **FR:pane.bounds.track** (P1): Pane view MUST follow a window resize, a divider drag, a layout change, and a page zoom, with no gap and no overlap; Page MUST send, with the bounds, the layout facts (`diag`: slot top and height, toolbar top and bottom, strip height) so Host writes one `pane.bounds` log line when they change, with the rectangle Electron holds and the zoom factor; the PR strip MUST be capped in viewport units, never a percentage of the toolbar
  - **FR:pane.bounds.scale** (P1): Shell MUST convert the page's CSS pixels to window pixels with the page zoom
  - **FR:pane.bounds.factor** (P1): Shell MUST take the factor from the window itself (the content width in window pixels over the CSS width of the page, which the page sends with its bounds) and use the zoom factor of the page only when the page sends none, so the view stays in its slot at any page zoom (0.5 to 3)
  - **FR:pane.bounds.zoom** (P1): The page MUST send its bounds again when the page zoom changes, even when its CSS rectangle is the same, and Shell MUST place the view again on a zoom change, a resize, a full screen change, and a new rectangle
- **FR:pane.layout** (P1): Page MUST split the content area between the board and the pane
  - **FR:pane.layout.default** (P1): Pane MUST open at 48% of the window, between 480 and 760px
  - **FR:pane.layout.min** (P1): Board MUST keep at least 640px
  - **FR:pane.layout.min.pane** (P1): Pane MUST keep at least 420px
  - **FR:pane.layout.divider** (P1): Page MUST give the owner a divider to drag, with the arrow keys, and reset on double-click
  - **FR:pane.layout.overlay** (P2): Window below 1100px wide MUST show the pane over the board, closed by `Esc` or a click outside
  - **FR:pane.layout.collapse** (P1): Close and `Cmd+\` MUST collapse the pane to leave the board full width
  - **FR:pane.layout.collapse.reopen** (P1): Reopen MUST restore the pane width and history
  - **FR:pane.layout.keep** (P2): Page MUST save pane open, width, and address in the page state and restore them on launch
- **FR:pane.active** (P1): Page MUST mark the row whose PR the pane shows
- **FR:pane.loading** (P1): Page MUST show a generic loading screen in the pane from the moment a page opens or navigates (`PaneState.load` is `loading`), and remove it when the page has loaded or failed
- **FR:pane.empty** (P2): Page MUST show an empty state in an open pane with no PR
  - **FR:pane.empty.next** (P2): Empty state MUST offer a button that loads the first PR of the first group
- **FR:pane.keys** (P2): Page MUST give these keys:
  - `Cmd+\` toggles the pane
  - `Cmd+[` goes back
  - `Cmd+]` goes forward
  - `F6` moves focus between board and pane
  - `Esc` in the pane returns focus to the active row
- **FR:pane.server** (P1): Shell MUST open a live-test server that the page opens with a PR address (`open(url, {server: prUrl})`) in the same pane as that PR, as a second view with two tabs, PR and Server
    - The Server tab MUST load only an http or https address on this machine with no sign-in in it, and MUST stay on the origin of its server
    - It MUST show or hide with the pane, and close when the pane closes or another PR loads
  - **FR:pane.zoom** (P2): Shell MUST enable pinch zoom (1x to 3x) and the wheel zoom gesture in the PR and Server views, keep the page zoom of each tab apart, and reset both to actual size when another PR loads; Cmd or Ctrl with plus, minus, and 0 zoom the tab shown.
  - **FR:pane.server.browser** (P1): Open in browser MUST open a local server address in the default browser only when sent beside its PR; a bare local address MUST be refused.
  - **FR:pane.server.auth** (P1): The Server tab MUST let a server app sign in with Microsoft Entra
    - It MAY navigate, by main frame, frame, or redirect, to `login.microsoftonline.com`, `login.microsoft.com`, `login.windows.net`, `login.live.com`, `sts.windows.net`, `*.b2clogin.com`, and `*.ciamlogin.com` over https and back
    - A popup to one of them, or to a blank page, MUST open as a child window in the session of the Server tab
    - Any other popup or address MUST be refused
    - **FR:pane.server.state** (P1): The pane state MUST carry the address of the PR view (`prUrl`) and, while a Server tab exists, the address of the Server view (`serverUrl`), whatever tab is shown, so the PR header and the address bar are exact
    - **FR:pane.state.load** (P1): Pane state MUST carry `load` for the tab shown: `loading` the moment an open or a navigation begins, `loaded` at the end of the load, `failed` when the load fails (a load the page cancelled is not a failure), so the page shows a loading screen at once
  - **FR:pane.tab.actions** (P1): Shell MUST do each pane action, Open in browser, Copy link, Reload, Back, Forward, Zoom, and Find, on the tab shown: the PR address on the PR tab, the server address on the Server tab; the page MUST ask for Open in browser and Copy link with the `external` and `copy` pane commands, so the shell reads the address of the tab
- **FR:pane.server.tabs** (P1): While the PR has a server, the toolbar of the pane MUST show a `PR` and a `Server` tab as one segmented control after the address, with the shown one selected and neither label wrapping; a click MUST send `{type: 'tab', tab}`; with no server the `Server` tab MUST NOT show
- **FR:pane.server.bar** (P1): On the Server tab the toolbar MUST keep the PR header, naming the PR, and add under it one editable address bar that shows the page of the server and loads what the owner types on Enter (`{type: 'navigate', url}`); the open-in-browser action and each pane action MUST act on the tab shown, and an address of another site MUST be refused with a notice
- **FR:pane.layer** (P1): Page MUST hide the pane only while Settings or Monitoring shows, and show it again with its address, history, and scroll when that closes
  - **FR:pane.layer.header** (P1): A popover, menu, or hover card that the pane header, the PR strip, or the pane Chat opens MUST mount in a pane layer that spans the window, so it opens beside its control and over the pane; the shell shows its snapshot of the pane under such a card. Cause of the old defect: those layers mounted in the clipped region beside the pane, whose edge is a floating boundary, so the card shifted to that edge, far from its control
  - **FR:pane.layer.region** (P1): Page MUST open every popover, menu, tooltip, dialog, flyout, and toast opened from the board in the region beside the pane, so no layer covers the pane or makes it hide
- **FR:pane.cover** (P1): Page MUST dim the pane under any dialog, and any flyout that overlaps the pane, by sending `{type: 'cover', on}` once for each change
  - **FR:pane.cover.menu** (P2): A menu or popover that overlaps the slot of the pane MUST cover the pane like a dialog, and MUST NOT cover it while it sits beside the slot
  - **FR:pane.cover.snapshot** (P1): Shell MUST send a snapshot of the view, hide the view, show the view again with the same bounds and no reload when the cover ends, and send `image: null` after the view is back, so nothing flashes
  - **FR:pane.cover.shared** (P1): Page MUST send the signal from one shared hook for every kind of dialog, and MUST NOT build a modal by hand
  - **FR:pane.cover.all** (P1): Every popover, menu, tooltip, balloon, toast, notice, picker, and dialog MUST cover the pane while it overlaps the slot, through the one shared hook and with no opt-in by the component; a new kind of floating surface MUST be added to that hook and MUST NOT ship without it.
- **FR:pane.notice** (P1): Page MUST show a one-line notice above the pane for sign-in needed, blocked address, load failure, and a stale PR
  - **FR:pane.notice.signin** (P1): Page MUST show a sign-in state in place of the pane, with a Sign in button, when a PR address answers 404 and the owner is not signed in to GitHub
    - Button MUST load the GitHub sign-in page in the pane, and return to the PR after sign-in
    - Page MUST also offer Open in browser
  - **FR:pane.notice.hidden** (P2): Page MUST say the PR is not visible to the signed-in account when a PR address answers 404 and the owner is signed in
  - **FR:pane.notice.error** (P1): Notice for a load failure MUST offer Retry and Open in browser
  - **FR:pane.notice.blocked** (P1): Notice for a blocked address MUST name the host and offer Open in browser
- **FR:pane.secure** (P1): Pane MUST run locked down
  - **FR:pane.secure.isolation** (P1): Pane MUST run with no preload, no Node integration, context isolation on, and the sandbox on
  - **FR:pane.secure.allow** (P1): Pane MUST allow navigation, redirect, and frame navigation only to `https://github.com/` addresses
  - **FR:pane.secure.sub** (P1): Pane MUST load subresources from GitHub asset hosts without allowing them as navigation
  - **FR:pane.secure.popup** (P1): Pane MUST load a `https://github.com/` window request in the pane and deny every other
  - **FR:pane.secure.permissions** (P1): Pane MUST deny every permission request and every download, except the sanitized clipboard write of the https://github.com origin (its copy buttons); it MUST never grant a clipboard read
  - **FR:pane.secure.tools** (P2): Pane MUST turn DevTools off in packaged builds
  - **FR:pane.secure.http** (P1): Pane MUST refuse `http:` addresses and never bypass a certificate error
  - **FR:pane.secure.auth** (P2): Shell MAY allow an extra sign-in host after the owner confirms it in the notice
    - The notice for a blocked address offers `Allow {host}`; the shell then loads the blocked address
    - The shell allows only a plain host name, over `https:`, and at most 10 hosts
  - **FR:pane.secure.auth.keep** (P2): Page MUST keep each confirmed host in the page state and send it to the shell at launch
- **FR:pane.bridge** (P1): Shell MUST answer the pane calls only for the window's own origin

### FR:link: Open one PR from another app

Project Maintainer needs a link to one pull request so that any app can take them to it in Reactor.

- **FR:link.@url** (P1): Interface: `reactor://{owner}/{repo}/{number}` and `reactor://{owner}/{repo}/pull/{number}`
- **FR:link.parse** (P1): Shell MUST ignore every link that is not exactly one of these forms, with GitHub name characters, a positive whole number, and a short length
  - **FR:link.parse.address** (P1): Reactor MUST build the GitHub address of the PR from the checked parts, and MUST NOT load an address that a link carries
- **FR:link.safe** (P1): A link MUST only show a PR, and MUST NOT act on it, run a command, send a message, or change a setting
- **FR:link.scheme** (P1): Installed app MUST register the `reactor` scheme on macOS and Windows, so a link starts a closed Reactor
  - **FR:link.scheme.dev** (P2): A run from source MUST take the scheme only when no other app holds it
  - **FR:link.scheme.dev.bundle** (P2): The macOS dev copy MUST declare the scheme and MUST start Reactor when a link opens it
- **FR:link.front** (P1): A link MUST bring the one Reactor window to the front
- **FR:link.wait** (P1): A link that arrives before the board is ready MUST wait for it, and the newest link wins
- **FR:link.show** (P1): Page MUST select the row of the linked PR and open the PR in the pane
  - **FR:link.show.hidden** (P1): Page MUST show a row that the view hides under one banner line, `Opened from a link`, with a close button and no chevron or count of its own, and MUST NOT change the saved filters or groups
  - **FR:link.show.outside** (P1): Page MUST open a PR that the queue does not hold in the pane from its GitHub address
- **FR:link.copy** (P2): Each menu that copies the link of a PR MUST offer Copy GitHub link and Copy Reactor link
- **FR:link.agent** (P3): Reactor MUST tell its agents the link form, and MUST tell them not to post it on GitHub

### Non-functional Requirements

- **NFR:test.e2e** (P2): The built app MUST have one end-to-end smoke in real Electron, with a fake GitHub, a fake claude, and a temp home, that checks the board, the pane, the chat history, the overlays over the pane, the stall of the host, the quit with seven sessions, the identity of a bin, and the buttons by author
- **NFR:privacy** (P1): Reactor MUST send no data off the machine except to GitHub, to Claude, to the npm registry, to the sites the owner lets agents read, and over the opt-in feedback path

## Data Model

None

## Architecture Constraints

None

## External Dependencies

- Electron
- `@xerilium/genesis-core` — config and i18n
- `@xerilium/genesis-ui` — values and themes
