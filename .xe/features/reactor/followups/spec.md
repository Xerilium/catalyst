---
id: reactor/followups
title: Reactor Follow-ups
description: Starts follow-up sessions from PR findings or owner notes in the same, a sister, or the Catalyst repo.
dependencies:
  - reactor/actions
  - reactor/board-page
  - reactor/github-connection
  - reactor/queue
  - reactor/sweep-driver
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor Follow-ups

## Purpose

Let separate work that a PR session finds, or that the owner names, start as its own fresh session in the right repo, with the owner in control of what starts. A follow-up never merges, takes a PR out of draft, or adds Autopilot.

## Scenarios

### FR:report: Collect follow-ups from a session report

Project Maintainer needs the systemic issues that an AI session finds listed in one place so that they never leave a PR comment asking for separate work.

- **FR:report.line** (P1): The prompt of each review, update, and resolve run MUST ask the session to end its report with one `REACTOR-FOLLOWUP:` line per item, holding `repo`, `kind` (`pr`, `issue`, or `catalyst-fix`), `title`, and `brief`
  > - @req FR:reactor/sweep-driver/decision.rebase.ask
  - **FR:report.line.brief** (P2): The prompt MUST ask for a brief that a fresh session can act on with no other context
- **FR:report.parse** (P1): Host MUST read each such line of the final report of a finished run into one follow-up (`FR:$followup`), and MUST drop a line that has no `repo`, a `kind` outside the three, or no `title`
  - **FR:report.parse.bad** (P2): Host MUST add one History note for a dropped line that names the PR and the reason
- **FR:report.allow** (P0): Host MUST accept a `repo` only when it is the repo of the PR, another known repo of Reactor (`FR:reactor/queue/policy.repos`), or the Catalyst repo, and MUST hold any other repo as `Not allowed`, never started
- **FR:report.dedupe** (P1): Host MUST merge items that name the same repo and the same title, ignoring case and spacing, into one follow-up, and MUST list each PR that found it as a source
  - **FR:report.dedupe.cause** (P2): Host MUST also merge items of one `kind` and `repo` whose briefs name the same cause
  - **FR:report.dedupe.open** (P1): Host MUST mark an item as `Already open` and start nothing when an open PR or issue in the target repo carries its tracking marker (`FR:track.marker`)
- **FR:report.context** (P1): Host MUST keep each follow-up in the Follow-ups section of the PR context of its source PR
  > - @req FR:reactor/sweep-driver/context.comment

### FR:list: See and approve follow-ups

Project Maintainer needs to see each follow-up with its repo, kind, and brief, and start it with one click, so that they decide what runs.

- **FR:list.details** (P1): Page MUST show the follow-ups of a PR as a `Follow-ups` field in the details of its row, each with its repo, kind, title, state, and brief
  > - @req FR:reactor/board-page/details.content
- **FR:list.group** (P1): Page MUST show each follow-up that waits for the owner as a row of the board group `Needs decision`, under the sub-group `Follow-ups`, with the source PR, the repo, and the title, and MUST NOT show a standalone group; the row MUST count in the tile, the header, and the flyout of Needs decision, and follow the repo filter of its source PR
- **FR:list.start** (P1): Page MUST offer `Start` on each follow-up that waits, which starts it (`FR:start`) with one click and no other confirm
- **FR:list.dismiss** (P1): Page MUST offer `Dismiss` on each follow-up that waits, and a dismissed follow-up MUST NOT return for the same source and title
- **FR:list.edit** (P2): Page MUST let the owner edit the brief before `Start`
- **FR:list.notice** (P1): Host MUST raise one notice when a run reports follow-ups, worded in plain words with the PR and the count, such as `FH 640: 2 follow-ups found`, and MUST raise no second notice for the same items
  - **FR:list.notice.repo** (P2): The notice MUST name each repo when the items name another repo, such as `FH 640: 1 follow-up in the Catalyst repo`
- **FR:list.states** (P1): Page MUST show one state per follow-up: `Waiting`, `Not allowed`, `Already open`, `Queued`, `Running`, `Done`, `Failed`, or `Dismissed`, with the reason for each of `Not allowed`, `Already open`, and `Failed`
- **FR:list.a11y** (P2): The list MUST work by keyboard and name each state as text

### FR:start: Start a follow-up as a fresh session

Project Maintainer needs each follow-up to run as its own fresh AI session in the target repo so that it never shares the context of the PR that found it.

- **FR:start.session** (P0): Host MUST start each follow-up as a fresh AI session with no context from the source run, in a worktree of the target repo, whose prompt holds the brief and the link to the source PR
  - **FR:start.session.action** (P1): Host MUST pick the action by kind: `/catalyst:fix` for `catalyst-fix`, `/catalyst:change` for a `pr` that changes an existing feature, and `/catalyst:create` for a `pr` that adds one; an `issue` MUST use the action of the matching change and MUST end with an issue, not a PR
  - **FR:start.session.draft** (P0): A session MUST open any PR it creates as a draft
  - **FR:start.session.guard** (P0): Host MUST run each follow-up session under the same guard as any run: no merge, no Ready, no label change, no push to the default branch, and no Autopilot
    > - @req FR:reactor/sweep-driver/switch.never
  - **FR:start.session.create** (P0): Only the follow-up session MUST create the issue or PR, and Host MUST create none itself
  - **FR:start.session.nospawn** (P0): Host MUST NOT let a follow-up session start another follow-up; its own `REACTOR-FOLLOWUP:` lines MUST list as items that wait for the owner
- **FR:start.cap** (P0): Host MUST count each follow-up session in the session limit, the run cap, and the capacity budget, and MUST queue it while a limit holds
  > - @req FR:reactor/sweep-driver/governor.sessions
  - **FR:start.cap.order** (P2): Host MUST start a queued follow-up after the work of an open PR that waits
- **FR:start.monitor** (P1): Host MUST show each follow-up session in Monitoring and write its start and end to History, with the source PR, the target repo, and the kind
  > - @req FR:reactor/sweep-driver/monitor.procs.workspace
- **FR:start.link** (P1): Host MUST add the link of the follow-up, and its state, to the Follow-ups section of the PR context of the source PR, and Page MUST show it as a link in the details of the row
- **FR:start.never** (P0): Host MUST NOT merge a follow-up PR, mark it Ready, or add Autopilot to it, and the board MUST treat it as any other PR from then on
- **FR:start.fail** (P1): When a follow-up session fails, Host MUST mark it `Failed` with the one-line cause and offer `Try again` and `Dismiss`, and MUST NOT start it again by itself

### FR:repo: Run in the right repo folder

Project Maintainer needs a follow-up in a sister repo to run in a local copy of that repo so that it never touches the checkout of the owner.

- **FR:repo.checkout** (P1): Host MUST use a worktree of the owner's checkout of the target repo when `origin` names it, and the cache clone at `~/.xe/reactor/repos/{owner}/{repo}` otherwise
  > - @req FR:reactor/sweep-driver/run.worktree.repo
- **FR:repo.clone** (P1): When the target repo is not cloned, Host MUST clone it into the cache clone folder with the GitHub sign-in of the owner, and then start the session
  - **FR:repo.clone.state** (P2): Page MUST show the follow-up as `Queued` with the line `Cloning {repo}` while the clone runs
  - **FR:repo.clone.fail** (P1): When the clone fails, Host MUST mark the follow-up `Failed` with the plain cause, such as `No access to {repo}`, and MUST NOT start a session
- **FR:repo.catalyst** (P1): Host MUST target the Catalyst repo of the owner for `catalyst-fix`, found by the repo of the Catalyst package that the board reads, and MUST treat it as a repo for which Reactor never starts by policy (`FR:policy.never`)
  - **FR:repo.catalyst.missing** (P2): When the Catalyst repo is unknown, Host MUST mark the follow-up `Not allowed` with the line `Catalyst repo is not set`
- **FR:repo.worktree** (P1): Host MUST remove the worktree of a follow-up as it removes any other, and MUST keep it while it has uncommitted changes or commits that are not pushed
  > - @req FR:reactor/sweep-driver/run.worktree.safe

### FR:policy: Auto-start only the safe ones

Project Maintainer needs the safe follow-ups to start by themselves, and nothing else, so that they act only on what needs them.

- **FR:policy.setting** (P1): Host MUST read `queue.followups.auto` (default `off`), and with `off` MUST start no follow-up without a click
- **FR:policy.auto** (P0): With `queue.followups.auto` set to `safe`, Host MUST start a follow-up by itself only when its repo is the repo of the source PR and its kind is `pr`, and the session opens a draft PR only
- **FR:policy.never** (P0): Host MUST NOT start by itself a follow-up of another repo, of the Catalyst repo, of kind `issue` or `catalyst-fix`, or one held as `Not allowed`, whatever the setting
- **FR:policy.rate** (P1): Host MUST start by itself at most one follow-up per source PR and 3 per hour, and MUST leave the rest as `Waiting`
- **FR:policy.off** (P1): Host MUST start no follow-up by itself while Auto-sweep is off
  > - @req FR:reactor/sweep-driver/switch
- **FR:policy.settings** (P2): Settings > Sweep MUST offer a `Follow-ups` row with `Ask me` and `Start safe ones`, and say in one line which ones are safe

### FR:own: Start a follow-up from the Comment box

Project Maintainer needs to start a follow-up from the comment box of a PR so that they act on what they see without a session report.

- **FR:own.option** (P1): The Comment box MUST offer a `Start follow-up` option that adds a repo picker and a kind picker, and MUST use the comment text as the brief
  > - @req FR:reactor/board-page/act.comment
  - **FR:own.option.repos** (P1): The repo picker MUST list the repo of the PR, the other known repos of Reactor, and the Catalyst repo, and MUST list no other repo
  - **FR:own.option.kind** (P1): The kind picker MUST offer `pr`, `issue`, and `catalyst-fix`, with `pr` first, and MUST offer `catalyst-fix` for the Catalyst repo only
  - **FR:own.option.empty** (P1): Page MUST hold `Start follow-up` while the comment text is empty or the repo is not picked, with the reason in a line
- **FR:own.post** (P1): Host MUST post the comment on the PR with the Reactor prefix before it starts the session, and the comment MUST say which repo and kind the follow-up uses
  > - @req FR:reactor/sweep-driver/context.comment.prefix
  - **FR:own.post.fail** (P1): When the post fails, Host MUST start no session and Page MUST keep the text in the box with the plain cause
- **FR:own.start** (P0): Host MUST start the session of an owner follow-up as `FR:start` does, as a fresh session through the same guard and with the same cap, tracking, and link
- **FR:own.approve** (P1): An owner follow-up MUST need no approval click, and `queue.followups.auto` MUST NOT change it
- **FR:own.dedupe** (P0): Host MUST NOT merge an owner follow-up away without saying so: when a match exists (`FR:report.dedupe`), Page MUST show the match and offer `Start anyway` and `Cancel`, and `Start anyway` MUST start it
  - **FR:own.dedupe.allow** (P1): An owner follow-up MUST still be limited to the allowed repos of `FR:report.allow`, and MUST NOT start the Catalyst repo or another repo outside the list
- **FR:own.source** (P2): Page MUST show the source of each follow-up as `Session report` or `You`

### FR:track: Never start the same follow-up twice

Project Maintainer needs a restart, a rerun, or a second report to never start the same follow-up again so that no duplicate PR appears.

- **FR:track.id** (P0): Host MUST give each follow-up a stable id from its repo, kind, and normalized title, and MUST keep the id with its state
- **FR:track.marker** (P1): The prompt MUST ask the session to put the line `<!-- reactor-followup:{id} -->` in the body of each issue or PR it creates
- **FR:track.keep** (P0): Host MUST save the follow-ups in `~/.xe/reactor/followups.json` atomically, and on a restart MUST NOT start a follow-up that is `Queued`, `Running`, or `Done`
  - **FR:track.keep.restart** (P1): Host MUST mark a `Running` follow-up whose session is gone after a restart as `Failed` with the line `Reactor stopped while this ran`, and MUST NOT start it again by itself
- **FR:track.rerun** (P1): A rerun of the source run, or the same line in a later report, MUST add its PR as a source of the existing follow-up and MUST start nothing
- **FR:track.drop** (P2): Host MUST drop a follow-up of a closed or merged source PR after 30 days, and MUST keep the History entries
- **FR:track.private** (P1): Host MUST keep no secret in the follow-up file

## Non-Functional Requirements

- **NFR:safe** (P0): A follow-up MUST never start a session for a repo outside the allow-list
- **NFR:test** (P1): A test MUST run no real session, no real clone, and no network

## Data Model

### FR:$followup: Follow-up

- `id` (string) — Stable id (`FR:track.id`)
- `repo` (string) — `owner/repo`
- `kind` (string) — `pr`, `issue`, or `catalyst-fix`
- `title` (string)
- `brief` (string) — What the fresh session acts on
- `sources` (object[]) — `pr` (`owner/repo#n`) and `origin` (`report` or `owner`)
- `state` (string) — `waiting`, `not-allowed`, `already-open`, `queued`, `running`, `done`, `failed`, or `dismissed`
- `reason` (string, optional) — Plain words
- `run` (string, optional) — The run id of the session
- `url` (string, optional) — The issue or PR the session created

## Architecture Constraints

- Follow-ups reuse the run, guard, governor, registry, and worktree rules of the sweep driver, and add no second runner or guard
- Host decides which repos are allowed; the prompt of a session never widens the list

## External Dependencies

- Git, GitHub CLI (`gh`), Claude Code, and Catalyst actions (`/catalyst:fix`, `/catalyst:change`, `/catalyst:create`)
