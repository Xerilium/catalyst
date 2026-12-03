---
id: reactor/queue
title: Reactor Queue
description: Library and CLI that list the pull requests that wait on the owner, in one order, one action each.
dependencies:
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor Queue

## Purpose

Answer "what must I do now, in order" from GitHub state and agent reviews, so every reader shows the same queue. A PR with no agent review of its current head is not ready for the owner and stays out of it.

## Scenarios

### FR:list: See what to do now

Project Maintainer needs to see one ordered queue of the PRs that wait on them so that they act on each in turn without reading GitHub.

- **FR:list.@cli** (P1): Interface: `catalyst pr queue [--json] [--md] [--config <file>]`; `--config` reads policy keys from the file instead of Genesis config
  - **FR:list.@cli.route** (P1): CLI MUST route `pr queue` to this command and never to the PR reconcile command
- **FR:list.action** (P1): Queue MUST give each row exactly one action
  - **FR:list.action.set** (P1): Action MUST be `autopilot`, `publish`, `approve`, `signoff`, `decide`, or `validate`
  - **FR:list.action.only** (P1): Row MUST carry no other status word
- **FR:list.order** (P1): Queue MUST rank all rows in one flat order by owner minutes, lowest first
  > - @req FR:policy.minutes
  - **FR:list.order.tie** (P2): Queue MUST break equal minutes by project order, first repos, then oldest
  - **FR:list.order.unknown** (P2): A PR with unknown spec lines MUST sort after PRs with the same minutes
- **FR:list.reason** (P1): Row reason MUST be fewer than 10 words
  - **FR:list.reason.once** (P1): Queue MUST render each reason once, so every reader prints the same words
  - **FR:list.reason.words** (P2): Reason MUST NOT contain the words hold, escalate, or blocked
- **FR:list.json** (P1): Command MUST print the queue as JSON when `--json` is set
- **FR:list.md** (P2): Command MUST print markdown when `--md` is set
  - **FR:list.md.table** (P2): Markdown MUST show one table of rank, linked PR, action, reason, and minutes
  - **FR:list.md.footer.live** (P2): Markdown MUST end with one `Pending live review` line that links each PR
  - **FR:list.md.footer.stalled** (P2): Markdown MUST follow with one line that counts the stalled PRs
  - **FR:list.md.footer.hidden** (P2): Markdown MUST follow with one line that counts the PRs not shown
- **FR:list.exit** (P2): Command MUST exit non-zero with a message when the token or the read fails

### FR:mine: See only PRs that wait on me

Project Maintainer needs to see only the PRs that wait on them so that no unreviewed, own-Autopilot, or others' PR costs attention.

- **FR:mine.group** (P1): Queue MUST place each PR in one of four groups, or in none
  - **FR:mine.group.processing** (P1): A PR with the Autopilot label that the owner wrote or is assigned to is `processing`
  - **FR:mine.group.waiting** (P1): A non-draft PR by another person is `waiting` when it requests the owner or sits in an owner's repo, and the owner has no current approval on it
  - **FR:mine.group.pending** (P1): A PR the owner wrote is `pending`
  - **FR:mine.group.paused** (P1): A PR the owner wrote with the paused label is `paused`, not `pending`
  - **FR:mine.group.exclude** (P2): A PR named in the `queue.exclude` policy list is in no group
- **FR:mine.state** (P1): Queue MUST name who holds each PR: `me`, `reviewer`, `ci`, `runner`, or `none`
  - **FR:mine.state.me** (P1): The holder is `me` when an agent asked the owner a question, the owner's sign-off thread is open, a workflow run waits for approval, or the PR carries the attention label
  - **FR:mine.state.reviewer** (P1): The holder is `reviewer` when another person, not a bot, has requested changes or been asked to review
  - **FR:mine.state.runner** (P1): The holder is `runner` when a check has waited for a runner for over one hour
  - **FR:mine.state.ci** (P1): The holder is `ci` when checks run and nothing else holds the PR
  - **FR:mine.state.none** (P1): The holder is `none` when no person, check, or runner holds the PR
  - **FR:mine.state.report** (P2): A report record for the current head MUST win over the rule result
- **FR:mine.reviewed** (P1): Queue MUST drop a PR with no agent review of its current head: a review by the owner's login on the head commit, not dismissed, whose body starts with an agent prefix
  - **FR:mine.reviewed.report** (P1): A report record whose `headSha` equals the head also counts as an agent review
- **FR:mine.autopilot** (P1): Queue MUST drop the owner's own Autopilot PR
- **FR:mine.ask** (P1): Queue MUST drop a PR whose only signal is the attention label with no written ask
- **FR:mine.owner** (P1): Queue MUST drop a PR that has none of the six actions in `FR:list.action.set`
- **FR:mine.other** (P1): Queue MUST drop a PR whose holder is `reviewer`

### FR:hidden: See why a PR is hidden

Project Maintainer needs to see why a PR is missing from the queue so that a missing PR is a known count, not a mystery.

- **FR:hidden.live** (P2): Queue MUST list a PR that awaits live validation in `pendingLive` and not in `rows`
- **FR:hidden.stalled** (P2): Queue MUST count in `stalled` each PR held by `none` that has a failing check, a merge conflict, or a thread that waits for a reply, when no agent report or active agent works on it
- **FR:hidden.count** (P2): Queue MUST count every PR read and not shown in `hidden`, a stalled PR included

### FR:policy: Set my own rules

Project Maintainer needs to set their own owners, minutes, and agent prefixes so that the queue follows their way of working and no code names a person or org.

- **FR:policy.@config** (P1): Interface: `queue.*` keys in Genesis config, or in the file named by `--config`
- **FR:policy.defaults** (P1): Policy MUST fall back to defaults with no org or person names
  - **FR:policy.defaults.minutes** (P2): Default minutes are autopilot 1, publish 2, approve 3, signoff 5, decide 5, validate 10
  - **FR:policy.defaults.rate** (P1): Default rate is 20 changed spec lines per minute, set by `queue.spec-lines-per-minute`
  - **FR:policy.defaults.prefixes** (P2): Default agent prefixes are `🤖 [AI]` and `⚛️ [Catalyst]`
- **FR:policy.minutes** (P1): Policy MUST set owner minutes to the action minutes plus changed spec lines divided by the rate, rounded down
  - **FR:policy.minutes.lines** (P1): Changed spec lines are the added and deleted lines of files under `.xe/`, files named `spec.md`, and markdown files under `docs/`
- **FR:policy.projects** (P2): Policy MUST group repos into named, ordered projects

### FR:trust: Trust the queue

Project Maintainer needs the queue to read GitHub with their own sign-in and to say when it cannot, so that no token leaks and a missing queue is never a silent failure.

- **FR:trust.auth** (P1): Reader MUST take the token from `GITHUB_TOKEN`, then `gh auth token`
  - **FR:trust.auth.private** (P1): Reader MUST NOT expose the token outside its module or in any output
  - **FR:trust.auth.missing** (P2): Reader MUST tell the owner to set `GITHUB_TOKEN` or run `gh auth login` when it finds no token
- **FR:trust.limit** (P1): Reader MUST stop at once when GitHub says the rate limit is used up
  - **FR:trust.limit.retry** (P1): Reader MUST NOT retry a rate-limited read
  - **FR:trust.limit.reset** (P1): Reader MUST report when the quota resets, from `Retry-After` (seconds or a date) or `X-RateLimit-Reset`, and a quarter hour from now when neither is sent

## Data Model

- **FR:$queue-list** (P1): **`QueueList`** — The contract every reader prints as is.
  - `v` (number) — Schema version, `1`
  - `at` (string) — Read time, ISO 8601
  - `user` (string) — Owner login
  - `rows` (@req FR:$queue-row) — Ordered rows
  - `pendingLive` (string[]) — PR urls that need live validation
  - `stalled` (number) — PRs that wait on an agent and have none
  - `hidden` (number) — PRs read and not shown, stalled PRs included
  - `limitedUntil` (string, optional) — Reset time of a GitHub rate limit, ISO 8601, set by a host while it holds
- **FR:$queue-row** (P1): **`QueueRow`** — One PR the owner must act on.
  - `url` (string) — PR link
  - `repo` (string) — `owner/name`
  - `number` (number) — PR number
  - `title` (string) — PR title
  - `action` (string) — The one next step, from `FR:list.action.set`
  - `reason` (string) — Rendered ask
  - `minutes` (number) — Owner minutes
  - `project` (string) — Policy project, else the repo owner
- **FR:$queue-facts** (P1): **`QueueFacts`** — Normalized GitHub state of one open PR.
  - `url`, `repo`, `number`, `title`, `author`, `draft`, `body` — Identity, kind, and description
  - `createdAt`, `updatedAt`, `headAt` (string, `headAt` optional) — ISO 8601 times of creation, last update, and head commit
  - `mergeable` (string) — GitHub merge state, such as `CONFLICTING`
  - `headOid` (string) — Head commit the reviews are checked against
  - `labels`, `assignees`, `requested` (string[]) — Labels, assignees, and requested reviewers
  - `reviews` (`{ author, state, body?, commitOid? }[]`) — Reviews, each with the commit it covers
  - `checks` (`{ name, state, startedAt?, required? }[]`) — CI check results, where state is `pass`, `fail`, `pending`, `action`, or `skip`
  - `threads`, `comments`, `files`, `pendingReview` (optional) — Fetched only for kept PRs

## Architecture Constraints

- **FR:arch.pure** (P1): Rules MUST be pure functions of their inputs
- **FR:arch.fetch** (P2): Reader MUST take `fetch` as an input
- **FR:arch.read.page** (P1): Reader MUST page the search past 50 PRs
- **FR:arch.read.ci** (P2): Reader MUST fetch CI results apart from the PR search
- **FR:arch.read.retry** (P2): Reader MUST retry a read that GitHub answers with status 502, 503, or 504, up to twice
- **FR:arch.read.light** (P1): Reader MUST read every PR through REST in a light first pass
  - **FR:arch.read.light.detail** (P1): Reader MUST fetch threads, comments, files, and CI only for the PRs the caller keeps
  - **FR:arch.read.light.scope** (P2): Reader MUST limit the authored and review-requested searches to the owners when owners are set
- **FR:arch.read.limit.signal** (P1): A rate limit is status 429, status 403 with no quota left, a `Retry-After`, or a secondary-limit message, or a GraphQL rate limit error

## External Dependencies

- GitHub GraphQL and REST APIs
- Genesis config-settings
