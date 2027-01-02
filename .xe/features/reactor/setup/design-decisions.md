# Design Decisions: Reactor Setup

## Setup is its own feature that extends the preflight

- **Decision**: Setup is a new feature. The preflight stays as the gate of the Auto-sweep switch. Setup adds the install, the sign-in, and the skip around it, and takes the `claude` and `auth` answers from the preflight.
- **Date**: 2026-12-23
- **Why**: The preflight answers "may the switch turn on". Setup answers "what is missing on this computer and how do I fix it". One check and one reason keep the two from disagreeing.
- **Rejected**: Deprecating the preflight and Auto-sweep setup panel FRs. They still gate the switch, and Setup links from them.
- **Evidence**: `FR:reactor/sweep-driver/preflight.check`, `FR:reactor/sweep-driver/gauge.popover.setup`.

## Install only from official channels, one click each, in a visible terminal

- **Decision**: Commands are a fixed table: Xcode Command Line Tools and Homebrew on macOS, winget on Windows, plus npm for Claude Code. Each runs in the terminal panel after one click that shows the command and source. Reactor refuses any other command and any piped script.
- **Date**: 2026-12-23
- **Why**: The owner sees and can copy what runs, a system password goes to the OS prompt and not to Reactor, and a fixed table cannot be turned into arbitrary execution.
- **Rejected**:
  - The Claude Code `curl | bash` installer. It pipes a script to a shell.
  - Installing Homebrew for the owner. Its official install is also a piped script, so Reactor opens `brew.sh` instead.
  - `Install all`. One click for one tool keeps each approval explicit.
  - A silent background install. It breaks consent.
- **Evidence**: [Claude Code setup](https://docs.claude.com/en/docs/claude-code/setup); [GitHub CLI install](https://github.com/cli/cli#installation); [winget install](https://learn.microsoft.com/en-us/windows/package-manager/winget/install); [Homebrew](https://brew.sh).

## Sign-in runs in the tool's own flow; Reactor only polls the status

- **Decision**: `gh auth login --web` and `claude auth login` run in the terminal panel. Reactor reads only `gh auth status` and `claude auth status` to show the green check.
- **Date**: 2026-12-23
- **Why**: The tool prints the one-time code and opens the browser, so Reactor never sees a secret. A status read proves success without output scraping.
- **Rejected**: Reading terminal output to detect success. It exposes the code and breaks on a wording change. A Reactor device flow also waits on the GitHub App decision (`reactor/github-connection`).
- **Evidence**: [gh auth login](https://cli.github.com/manual/gh_auth_login); `FR:reactor/sweep-driver/signin.start`.

## Detection reads the sign-in shell path

- **Decision**: Host looks for each tool on the sign-in shell path and the usual install folders, such as `/opt/homebrew/bin`.
- **Date**: 2026-12-23
- **Why**: An app started from the dock gets a short path, so a tool that works in Terminal looks missing. A false "missing" is blame the owner did not earn.
- **Rejected**: The process path alone.
- **Evidence**: Electron apps on macOS inherit the launchd path, not the shell path ([Electron issue on `PATH` for GUI apps](https://github.com/electron/electron/issues/550)).

## State is kept small and always rechecked

- **Decision**: Host keeps only skips, the last step, and the last pass time. Every `ready` is proven live before it shows green.
- **Date**: 2026-12-23
- **Why**: A kept green check goes stale when a tool is removed or a sign-in expires. Resume needs only the owner's choices.
- **Rejected**: Keeping each result. It hides drift.

## Genesis is bundled, not a setup item

- **Decision**: Genesis ships inside the app, so it is not detected or installed. Setup checks only the items the owner can fix: `git`, `gh`, `node`, `claude`, the two sign-ins, and Catalyst in repos.
- **Date**: 2026-12-23
- **Why**: A bundled library has no owner action. A row the owner cannot act on is noise.
- **Rejected**: A Genesis row. `FR:reactor/app/host.genesis` already fails loudly at load.

## First open shows the dialog but never blocks the board

- **Decision**: The dialog opens until every item is `ready` or `skipped`, and the owner can close it. Only the GitHub sign-in holds the board, and only because nothing can load without it.
- **Date**: 2026-12-23
- **Why**: Forced wizards raise abandonment. Skip with a plain consequence respects the owner and still shows the gap.
- **Rejected**: A blocking wizard.

## Offline shows what cannot be done

- **Decision**: Offline, detection still runs. Installs and sign-ins show `Cannot do now` with one line, and the dialog rechecks when the network returns.
- **Date**: 2026-12-23
- **Why**: Local detection needs no network, and a plain reason keeps a network failure from reading as a broken tool.
- **Rejected**: Failing the whole dialog on no network.

## Mac first, Windows second, Linux detect-only

- **Decision**: macOS and Windows have full install tables. Linux shows detection and vendor pages only.
- **Date**: 2026-12-23
- **Why**: Linux package managers differ by distribution, so a fixed official table has no single answer. Mac and Windows have one official manager each.
- **Rejected**: A Linux table in v1.
