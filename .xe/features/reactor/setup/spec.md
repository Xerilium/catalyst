---
id: reactor/setup
title: Reactor Setup
description: First-run and repair walkthrough that installs missing tools from official sources and guides each sign-in.
dependencies:
  - reactor/app
  - reactor/board-page
  - reactor/github-connection
  - reactor/sweep-driver
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor Setup

## Purpose

Take a new owner from a fresh install to a working Reactor without leaving it, and repair the same setup later. Reactor never holds a password, token, or code.

## Scenarios

### FR:first: Get ready on the first open

Project Maintainer needs Reactor to find what is missing on a fresh computer and walk through it so that the board and the AI actions work without a terminal guide.

- **FR:first.@http** (P1): Interface: `GET /api/setup` answers each item (`FR:$item`), `POST /api/setup/recheck` checks again, `POST /api/setup/skip` and `POST /api/setup/unskip` set a skip, `POST /api/setup/install` runs one install (`FR:install`), and `POST /api/setup/signin` starts one sign-in (`FR:signin`)
- **FR:first.detect** (P1): Host MUST check each item (`FR:$item`) by running the tool's own version or status command, with no install and no change
  - **FR:first.detect.items** (P1): Host MUST check these items: `git`, `gh` (the GitHub CLI), `node` (with `npx`), `claude` (Claude Code), `github-auth` (the `gh` sign-in, or a `GITHUB_TOKEN`), `claude-auth`, and `catalyst` (Catalyst in each repo the board reads)
    > - @req FR:reactor/sweep-driver/preflight.check
    > - @req FR:reactor/github-connection/auth.token
    > - @req FR:reactor/app/host.catalyst
  - **FR:first.detect.path** (P1): Host MUST look for each tool on the sign-in shell path of the owner, and on the usual install folders of the platform, so a tool the owner installed is found when Reactor starts from the dock or the Start menu
  - **FR:first.detect.reuse** (P1): Host MUST take the `claude`, `claude-auth`, and `cloud` answers from the same check as the switch, so one reason is the same everywhere
    > - @req FR:reactor/sweep-driver/preflight.page.where
  - **FR:first.detect.fast** (P2): Host MUST answer the check in under 5 seconds on a computer with every tool present
- **FR:first.open** (P1): Page MUST open the setup dialog (`FR:walk`) on the first open, and again on each open until every tool and sign-in is `ready` or `skipped`, and MUST gate the app while a required item is missing (`FR:wizard.gate`)
  - **FR:first.open.board** (P1): Once every required item is `ready`, Page MUST show the board and the queue behind a dialog that the owner closes, and MUST NOT block a read that needs only the GitHub sign-in
  - **FR:first.open.none** (P1): Page MUST NOT open the dialog when every item is `ready` or `skipped`
- **FR:first.mac** (P1): Setup MUST work on macOS first, with the same items and steps on Windows (`FR:platform.windows`)
- **FR:first.resume** (P1): Host MUST keep the skips, the step the owner was on, and the time of the last full pass in the Reactor settings folder across restarts, and MUST read the state of every other item live
  - **FR:first.resume.live** (P1): Host MUST treat a kept `ready` as unproven and check it again before it shows a green check
  - **FR:first.resume.open** (P2): Page MUST reopen the dialog on the step the owner was on after a restart
- **FR:first.private** (P1): Host MUST NOT read, log, or keep a password, token, one-time code, or terminal output of a sign-in
  > - @req NFR:reactor/app/privacy

### FR:walk: Follow one step at a time

Project Maintainer needs a short list of what is missing with one next action so that they never guess what to do.

- **FR:walk.dialog** (P1): Page MUST name the dialog `Set up Reactor` for assistive tools and show it as one screen for each unmet need (`FR:wizard`), with one state mark and one main button in the footer
  - **FR:walk.dialog.states** (P1): Page MUST show one state per need: `Ready` with a green check, `Needs install`, `Needs sign-in`, `Checking`, `Installing` or `Signing in` with a spinning mark, `Skipped`, or `Cannot do now` with the reason
  - **FR:walk.dialog.order** (P1): Page MUST order the needs `git`, `node`, `gh`, `claude`, `github-auth`, `claude-auth`, and MUST hold an action until the items it needs are ready, with a line that names the item to finish first
  - ~~**FR:walk.dialog.done**~~: [deprecated: FR:wizard.done] On the last step, Page showed `Done` as the main button, and the lead `Reactor is ready. The rest is optional.`
  - **FR:walk.dialog.close** (P1): When the owner closes the dialog while an install or sign-in runs, Page MUST keep it running and show one notice that opens the dialog again

### FR:wizard: Answer one question at a time

Project Maintainer needs setup to ask one plain question at a time, only for what is missing, so that setup feels short and calm.

- **FR:wizard.need** (P1): Page MUST show one screen for the first unmet need, and no screen for a need that is ready, in the order `git`, `node`, `gh`, `claude`, `github-auth`, `claude-auth`
  - **FR:wizard.need.one** (P1): Each screen MUST hold the tool name, one plain line, one state mark, and one main button
  - **FR:wizard.need.auto** (P1): Page MUST move to the next unmet need by itself when the check shows the tool ready
  - **FR:wizard.need.none** (P1): Page MUST open no screen when every need is ready or skipped
- **FR:wizard.defaults** (P1): Host MUST choose every setting that has a safe default, with no question
  - **FR:wizard.defaults.signin** (P1): Host MUST count a `gh` sign-in or a `GITHUB_TOKEN` it finds as ready, with no screen
  - **FR:wizard.defaults.repos** (P1): Host MUST include the repos that the GitHub sign-in can read and ask no repo question in setup
  - **FR:wizard.defaults.later** (P1): Page MUST leave Catalyst install, Autopilot, commands, and the cloud environment to Settings
- **FR:wizard.main** (P1): Page MUST show the main button in the footer with the tool name in its label, such as `Install Node` or `Sign in to GitHub`; one click starts one install or one sign-in (`FR:install`, `FR:signin`)
  - **FR:wizard.main.command** (P1): The screen MUST show the exact command of its own tool only
  - **FR:wizard.main.work** (P1): The state mark MUST spin while the install or sign-in runs, with no progress bar
- **FR:wizard.progress** (P1): Page MUST show progress as one thin line that fills as needs become ready, with no step list and no step number, and `n of m` for assistive tools only
- **FR:wizard.quiet** (P1): Page MUST NOT show cards, a list of every tool, chips, or a log; the terminal and `Details` stay folded until the owner opens them
- **FR:wizard.words** (P1): Page MUST name each tool by its product name, with no id and none of the words `auth`, `item`, `path`, or `token`
- **FR:wizard.genesis** (P2): Page MUST build the dialog from Genesis parts, with no custom control
- **FR:wizard.skip** (P1): Page MUST offer one `Skip for now` per screen of an optional need, which marks it `Skipped` and moves on
- **FR:wizard.gate** (P1): While a required item (`git`, `node`, or `gh`) is not `ready`, Page MUST show only the screen of the first unmet required need in the whole window, with no board, and MUST continue to the dialog by itself once every required item is `ready`
  - **FR:wizard.gate.optional** (P1): Page MUST NOT hold the app for `claude`, `github-auth`, or `claude-auth`; the owner may skip each
  - **FR:wizard.gate.noskip** (P1): While the gate shows, Page MUST NOT offer `Skip for now`, `Back`, or `Close`
- **FR:wizard.nav** (P1): Page MUST offer `Back` after the first screen and `Close` in the header of the sheet
  - **FR:wizard.nav.recheck** (P2): Page MUST NOT show `Check again` in the footer, except while offline (`FR:offline.cannot`) or when the owner runs a command in their own terminal
- **FR:wizard.start** (P1): Page MUST open on the first unmet need, so a need that is ready or skipped is passed with no click
  - **FR:wizard.start.settings** (P1): The Setup check card of Settings MUST open the dialog on that same need
- **FR:wizard.done** (P1): When the last need is ready or skipped, Page MUST show `Reactor is ready` and close the dialog at once
- **NFR:mode** (P1): Setup MUST NOT change the permission mode of any other session
- ~~**FR:wizard.steps**~~: [deprecated: FR:wizard.need] Page showed one of three steps: `Install`, `Sign in`, and `Repos`
  - ~~**FR:wizard.steps.install**~~: [deprecated: FR:wizard.main.command] Step 1 listed each tool with a check and showed the command of the next missing tool only
  - ~~**FR:wizard.steps.main**~~: [deprecated: FR:wizard.main] Step 1 showed the main button in the footer with the tool name in its label
  - ~~**FR:wizard.steps.progress**~~: [deprecated: FR:wizard.main.work] The row showed a spinning mark while its install or sign-in ran
  - ~~**FR:wizard.steps.signin**~~: [deprecated: FR:wizard.main] Step 2 listed `GitHub` then `Claude Code` with one sign-in button each
- ~~**FR:wizard.indicator**~~: [deprecated: FR:wizard.progress] Page showed three labeled steps and `Step n of 3` to screen readers only
- ~~**FR:wizard.nav.skip**~~: [deprecated: FR:wizard.skip] Page offered one `Skip for now` per step on steps 1 and 2
- ~~**FR:wizard.repos**~~: [deprecated: FR:wizard.defaults.later] Step 3 showed `Collections`, `Catalyst`, and a collapsed `More options`
  - ~~**FR:wizard.repos.set**~~: [deprecated: FR:wizard.defaults.later] `Set up` on a Repos row opened the matching Settings section
  - ~~**FR:wizard.repos.keep**~~: [deprecated: FR:wizard.defaults] Host kept the choice of each option of step 3
  - ~~**FR:wizard.repos.done**~~: [deprecated: FR:wizard.done] Step 3 ended with `Done`

- **FR:walk.copy** (P1): Page MUST word each row as the tool by its name and the next action, in plain words, with no blame and no error code in the first line
  - **FR:walk.copy.example** (P2): The first line reads like `GitHub CLI is not installed. Install it with Homebrew.` or `Claude Code is not signed in. Sign in.`; a raw error shows only under `Details`
- **FR:walk.why** (P2): Each row MUST say in one line what the item is for, and each required item MUST be marked `Needed for the board` or `Needed for AI actions` or `Needed to install Catalyst`
- **FR:walk.a11y** (P2): The dialog MUST work by keyboard, name each state as text beside its icon, and announce a state change once

### FR:install: Install a missing tool

Project Maintainer needs to install a missing tool from its official source with one click so that they trust what runs.

- **FR:install.confirm** (P1): Page MUST show, before any install, the exact command, the source, and what it installs for the next missing tool, and MUST start the install only on one explicit click of the main button
  - **FR:install.confirm.one** (P1): One click MUST start one install of one item; Page MUST NOT offer `Install all`
  - **FR:install.confirm.copy** (P1): Page MUST offer a copy icon labeled `Copy command` so the owner can run the command in their own terminal
- **FR:install.official** (P1): Host MUST run an install only from the official channel of the tool: Homebrew, Xcode Command Line Tools, winget, npm, or the vendor installer the owner opens
  - **FR:install.official.table** (P1): The commands MUST be these, and Host MUST refuse any other command:
    - macOS `git`: `xcode-select --install`
    - macOS `gh`: `brew install gh`
    - macOS `node`: `brew install node`
    - macOS `claude`: `brew install --cask claude-code`
    - Windows `git`: `winget install --id Git.Git -e`
    - Windows `gh`: `winget install --id GitHub.cli -e`
    - Windows `node`: `winget install --id OpenJS.NodeJS.LTS -e`
    - Windows `claude`: `winget install --id Anthropic.ClaudeCode -e`
  - **FR:install.official.nopipe** (P1): Host MUST NOT run a command that downloads a script and pipes it to a shell, and MUST NOT run any install with no click
  - **FR:install.official.nobrew** (P1): While Homebrew is missing on macOS, Page MUST offer `Open the Homebrew installer page` for `brew.sh` in the browser of the owner, and MUST NOT install Homebrew itself
    - Page offers the vendor download page of each tool as the second choice: `cli.github.com`, `nodejs.org`
  - **FR:install.official.npm** (P2): While Node is ready and the platform channel is missing, Page MAY offer `npm install -g @anthropic-ai/claude-code` for `claude`
- **FR:install.terminal** (P1): Host MUST run each install in the terminal panel of the dialog, so the owner sees the output and types any system password there
  > - @req FR:reactor/sweep-driver/cloud.setup.terminal
  - **FR:install.terminal.fallback** (P2): When the pseudo terminal cannot load, Host MUST open the terminal app of the OS with the command
    > - @req FR:reactor/sweep-driver/cloud.setup.fallback
  - **FR:install.terminal.admin** (P1): Reactor MUST NOT ask for, read, or pass on an administrator password
- **FR:install.verify** (P1): Host MUST check the item again when the command ends, and Page MUST show a green check only when the tool answers its version command
  - **FR:install.verify.path** (P1): When the tool is installed but not found, Page MUST say `Installed. Reactor needs to restart to see it.` with `Restart Reactor`
  - **FR:install.verify.fail** (P1): When the command fails, Page MUST show the one-line cause and `Details`, keep the row open, and offer `Try again` as the main button and `Skip for now`
- **FR:install.catalyst** (P2): For the `catalyst` item, Page MUST list the repos without Catalyst and offer the install that opens a pull request, one repo per click
  > - @req FR:reactor/app/host.install
  - **FR:install.catalyst.can** (P2): Page MUST hold this action until `git`, `node`, `gh`, and `github-auth` are ready
    > - @req FR:reactor/app/host.install.can

### FR:signin: Sign in with the tool's own flow

Project Maintainer needs to sign in to GitHub and Claude where each tool asks so that Reactor never sees a secret.

- **FR:signin.start** (P1): The sign-in main button MUST run `gh auth login --web` for `github-auth` and `claude auth login` for `claude-auth` in the terminal panel, only on one click
  - **FR:signin.start.claude** (P1): For `claude-auth`, Host MUST reuse the sign-in start of the driver
    > - @req FR:reactor/sweep-driver/signin.start
  - **FR:signin.start.helper** (P2): Page MUST show one helper line under the terminal that says what the tool will ask next, such as `Copy the one-time code, then finish in your browser`
- **FR:signin.private** (P1): Host MUST NOT read the terminal output of a sign-in and MUST NOT edit the settings or the credential store of `gh` or Claude Code
- **FR:signin.detect** (P1): Host MUST check `gh auth status` and `claude auth status` every 2 seconds while a sign-in terminal is open, end the terminal when the sign-in shows, and show a green check
  > - @req FR:reactor/sweep-driver/preflight.check
- **FR:signin.token** (P2): A `GITHUB_TOKEN` in the environment MUST count as a ready `github-auth` and MUST say so with its source
  > - @req FR:reactor/github-connection/auth.account
- **FR:signin.cancel** (P1): `Cancel` MUST end the terminal and keep the row open with no error
- **FR:signin.expired** (P2): A sign-in that ran out MUST show as `Needs sign-in` with `Sign in expired`
  > - @req FR:reactor/sweep-driver/signin.kind

### FR:skip: Skip a step with a plain consequence

Project Maintainer needs to skip a step they do not want so that setup never traps them.

- **FR:skip.action** (P1): Page MUST offer one `Skip for now` per screen (`FR:wizard.skip`), with no confirm and no `Skip` on a row
- **FR:skip.consequence** (P1): Page MUST say the plain consequence in the line of each optional row, before the skip and on the skipped row, such as `Without Claude Code, Reactor cannot run AI actions. The board still works.`
  - **FR:skip.consequence.table** (P1): The consequences MUST be: `git` and `node`: Reactor cannot install Catalyst in repos; `gh`: Reactor cannot install Catalyst and cannot read GitHub unless `GITHUB_TOKEN` is set; `claude` and `claude-auth`: no AI actions and no Auto-sweep; `github-auth`: the board cannot read GitHub; `catalyst`: Catalyst actions skip that repo
- **FR:skip.undo** (P1): A skipped row MUST offer `Set up` to bring it back, and a skip MUST NOT stop a later check from reporting the real state
- **FR:skip.gate** (P1): A skip MUST NOT turn a required check of the switch green: Auto-sweep stays off while its required checks fail
  > - @req FR:reactor/sweep-driver/preflight.block
- **FR:skip.quiet** (P2): Page MUST NOT reopen the dialog for a skipped item, and MUST keep one calm line in Settings that lists the skipped items

### FR:offline: Work with no network

Project Maintainer needs setup to say what it cannot do offline so that a network failure is not read as a broken tool.

- **FR:offline.detect** (P1): Host MUST detect that the network is missing from a failed reach of `github.com` and the npm registry, and MUST answer `offline` with the check
- **FR:repos.count** (P2): Once GitHub is signed in, the setup view MUST report how many repos the sign-in can read and, when the read failed, the plain reason
- **FR:repos.save** (P2): Host MUST save owner and repo names the page sends to the owners Reactor reads, once each, and refuse a bad name with a plain message
- **FR:repos.screen** (P2): When every need is met and the sign-in reads no repo, Page MUST open one screen `Choose your repos` that takes owner and repo names, sends them once each, shows the plain reason when Host refuses a name or the read failed, and stays quiet after `Skip for now`
- **FR:offline.local** (P1): While offline, Host MUST still detect each installed tool and each sign-in that the tool reports with no network
- **FR:offline.cannot** (P1): While offline, Page MUST mark each install and each sign-in `Cannot do now`, say `Reactor cannot reach the internet. Installs and sign-ins need it.`, and keep `Skip for now` and `Check again`
- **FR:offline.back** (P2): Page MUST check again when the network returns and refresh the rows with no click

### FR:repair: Run the Setup check again from Settings

Project Maintainer needs to rerun the check later and fix what broke so that Reactor recovers from a changed machine.

- **FR:repair.card** (P1): Settings MUST show a `Setup check` card that lists each item with its state and `Check again`
  > - @req FR:reactor/board-page/settings
  - **FR:repair.card.open** (P1): The card MUST open the same dialog (`FR:walk`) on the first unmet need (`FR:wizard.start.settings`)
  - **FR:repair.card.gate** (P1): Settings MUST show the `Setup check` card only while a required item (`FR:wizard.gate`) is not `ready`
- **FR:repair.card.summary** (P2): The card MUST show one line: `All set` or the count of items that need action
- **FR:repair.fix** (P1): `Fix` on a row MUST run the same install or sign-in as the first run, with the same click and the same terminal
- **FR:repair.drift** (P2): Page MUST raise one notice when a tool that was ready is gone, or a sign-in that was ready ran out, naming the tool and the action
  > - @req FR:reactor/sweep-driver/block.notice
- **FR:repair.switch** (P1): The Auto-sweep setup panel and the Settings summary MUST link to this dialog for a missing tool or sign-in, and MUST keep their own checks for limits
  > - @req FR:reactor/sweep-driver/gauge.popover.setup
  > - @req FR:reactor/sweep-driver/preflight.page.sheet

### FR:platform: Work the same on Windows

Project Maintainer needs the same walkthrough on Windows so that a Windows computer gets the same result.

- **FR:platform.windows** (P2): On Windows, Host MUST use the commands for Windows in `FR:install.official.table`, run them in the ConPTY terminal, and check the same items
  - **FR:platform.windows.winget** (P2): While `winget` is missing, Page MUST offer the vendor download page of the tool and say winget comes with App Installer from Microsoft
  - **FR:platform.windows.git** (P2): `git` MUST be ready before `claude`, because Claude Code on Windows needs Git for Windows
  - **FR:platform.windows.path** (P2): Host MUST read the machine and user `PATH` again after an install and MUST NOT need a restart when it finds the tool
- **FR:platform.linux** (P4): Linux MAY show the detection and the vendor pages only, with no install command

### Non-functional Requirements

- **NFR:safe** (P1): Reactor MUST run no install command, sign-in, or download with no click
- **NFR:private** (P1): Reactor MUST send no data off the machine for setup except to the official install sources, GitHub, and Claude
- **NFR:test** (P1): A test MUST run no real install, no real sign-in, and no network

## Data Model

### FR:$item: Setup item

- `id` (string) — `git`, `gh`, `node`, `claude`, `github-auth`, `claude-auth`, or `catalyst`
- `state` (string) — `ready`, `missing`, `needs-signin`, `checking`, `skipped`, or `blocked`
- `version` (string, optional) — The version line the tool answers
- `needs` (string[]) — The ids that must be ready first
- `purpose` (string) — Board, AI actions, or Catalyst install
- `install` (object, optional) — `command`, `source`, `channel` for the platform
- `reason` (string) — Plain words; empty when ready
- `repos` (string[], optional) — For `catalyst`, the repos without it

### FR:$setup-state: Kept setup state

- `skipped` (string[]) — Ids the owner skipped
- `step` (string, optional) — Id of the last open need
- `lastPass` (string, optional) — Time of the last full pass

## Architecture Constraints

- Setup reuses the terminal panel and the preflight of the sweep driver, and adds no second terminal or check

## External Dependencies

- Homebrew, winget, npm
- GitHub CLI (`gh`), Claude Code, Git, Node
