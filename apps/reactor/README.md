# Reactor

Reactor is a desktop app for your pull requests. It shows each PR that needs you or waits for AI, in one board. It can also run AI sessions on them.

## Run from source

You need Node.js, pnpm, Git, the GitHub CLI, and a checkout of Genesis (the UI packages).

```sh
export GENESIS_DIR=<your Genesis checkout>
# From the repo root:
pnpm install --filter './apps/*' --filter './packages/*'
cd apps/reactor
pnpm start
```

See [dev notes](docs/dev.md) for tests and [releasing](docs/release.md) for installers.

## Sign in

- **GitHub:** run `gh auth login`, or set `GITHUB_TOKEN`. Settings > Account shows which one Reactor uses.
- **Claude Code:** AI actions need Claude Code, signed in. Setup shows what is missing and helps you fix it.
- **PR pane:** the PR page inside Reactor asks you to sign in to GitHub once.

## The board and actions

PRs are in groups, such as Needs decision, Queued for AI, and Waiting on others. Open a row menu to act:

- **Review, Sweep, Assist:** ask AI to review the PR, update it, or move it forward.
  - On a PR you did not write, AI can only read and comment. It cannot change the code.
  - A bot PR you took over counts as yours.
- **Loop:** review and update rounds until the review is clean. It uses more tokens.
- **Approve, Request changes:** submit your review on a PR of another person.
- **Autopilot:** add the Autopilot label to your PR. Reactor then works it until it can merge.
- **Assign:** choose who acts next.
- **Message:** leave an instruction for the AI.
- **Snooze, Pin:** hide the PR until Monday, or keep it first.

**Focus** shows one PR that waits on you at a time. It holds each action for 8 seconds, so you can undo it.

## Auto-sweep

Auto-sweep updates and reviews PRs in the background. Turn it on from the Auto-sweep menu. Reactor first checks what it needs.

To stop it, choose **Finish current work, then stop** or **Stop and save**.

## Settings

Settings has your account, the repos Reactor reads, Catalyst repos and their upgrades, other repos, Auto-sweep limits, and notifications.

## Troubleshooting

- **No PRs or "No sign-in found":** run `gh auth login`, then refresh.
- **Auto-sweep waits:** open the Auto-sweep menu to see why.
- **AI actions fail:** sign in to Claude Code, then try again.
- **A repo is missing:** check which repos Reactor reads in Settings.
- **Updates:** Reactor does not check for updates yet. Pull the latest code, or install a newer build.
- **Still stuck:** choose Help > Report an issue.
