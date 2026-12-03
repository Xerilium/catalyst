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
  - **FR:list.@cli.route** (P1): CLI MUST route `pr queue` to the queue command
  - **FR:list.@cli.bin** (P2): CLI MUST take the queue command's path from the `CATALYST_QUEUE_BIN` setting, in the environment or Genesis config
  - **FR:list.@cli.config** (P2): Command MUST exit 2 with usage when `--config` has no file after it
- **FR:list.action** (P1): Queue MUST give each row exactly one action
  - **FR:list.action.set** (P1): Queue MUST pick the action from `autopilot`, `publish`, `approve`, `signoff`, `decide`, and `validate`
  - **FR:list.action.only** (P1): Queue MUST show the action as the only status word of a row
- **FR:list.order** (P1): Queue MUST rank all rows in one flat order by owner minutes, lowest first
  > - @req FR:policy.minutes
  - **FR:list.order.tie** (P2): Queue MUST break equal minutes by project order, then first repos, then oldest PR
  - **FR:list.order.unknown** (P2): Queue MUST sort a PR with unknown spec lines after PRs with the same minutes
- **FR:list.reason** (P1): Queue MUST give each row a reason of fewer than 10 words
  - **FR:list.reason.once** (P1): Queue MUST render each reason once for every reader
  - **FR:list.reason.words** (P2): Queue MUST omit the words hold, escalate, and blocked from a reason
- **FR:list.json** (P1): Command MUST print the queue as JSON when `--json` is set
- **FR:list.md** (P2): Command MUST print markdown when `--md` is set
  - **FR:list.md.table** (P2): Markdown MUST show one table of rank, linked PR, action, reason, and minutes
  - **FR:list.md.footer.live** (P2): Markdown MUST end with one `Pending live review` line that links each PR
  - **FR:list.md.footer.stalled** (P2): Markdown MUST follow with one line that counts the stalled PRs
  - **FR:list.md.footer.hidden** (P2): Markdown MUST follow with one line that counts the PRs not shown
  - **FR:list.md.footer.unread** (P2): Markdown MUST follow with one line that counts the PRs that could not be read when `unread` is set
- **FR:list.exit** (P2): Command MUST exit non-zero with a message when the token or the read fails

### FR:mine: See only PRs that wait on me

Project Maintainer needs to see only the PRs that wait on them so that no unreviewed, own-Autopilot, or others' PR costs attention.

- **FR:mine.group** (P1): Queue MUST place each PR in at most one of four groups
  - **FR:mine.group.processing** (P1): Queue MUST place a PR in `processing` when it has the Autopilot label and involves the owner
    - Involves: the owner wrote the PR or is assigned to it
  - **FR:mine.group.waiting** (P1): Queue MUST place a non-draft PR by another person in `waiting` when it concerns the owner
    - Concerns: it requests the owner, or it sits in an owner's repo
    - **FR:mine.group.waiting.approved** (P1): Queue MUST keep a PR out of `waiting` when the owner has a current approval on it
  - **FR:mine.group.pending** (P1): Queue MUST place a PR the owner wrote in `pending`
  - **FR:mine.group.paused** (P1): Queue MUST place a PR the owner wrote with the paused label in `paused` instead of `pending`
  - **FR:mine.group.exclude** (P2): Queue MUST place a PR named in the `queue.exclude` policy list in no group
  - **FR:mine.group.exclude.repo** (P2): Queue MUST match a `queue.exclude` entry only when it is `owner/repo#n` or a PR url
    - A bare `#n` names no repo and matches nothing
- **FR:mine.state** (P1): Queue MUST name the holder of each PR as `me`, `reviewer`, `ci`, `runner`, or `none`
  - **FR:mine.state.me** (P1): Queue MUST name `me` as the holder when any of these holds:
    - An agent asked the owner a question
    - The owner's sign-off thread is open
    - A workflow run waits for approval
    - The PR carries the attention label
  - **FR:mine.state.reviewer** (P1): Queue MUST name `reviewer` as the holder when another person has requested changes or been asked to review
    - A bot is not a person
  - **FR:mine.state.runner** (P1): Queue MUST name `runner` as the holder when a check has waited for a runner for over one hour
  - **FR:mine.state.ci** (P1): Queue MUST name `ci` as the holder when checks run and nothing else holds the PR
  - **FR:mine.state.none** (P1): Queue MUST name `none` as the holder when no person, check, or runner holds the PR
  - **FR:mine.state.report** (P2): Queue MUST prefer a report record for the current head over the rule result
- **FR:mine.reviewed** (P1): Queue MUST drop a PR with no agent review of its current head
  - **FR:mine.reviewed.match** (P1): Queue MUST count a review as an agent review when it meets all of these:
    - The owner's login wrote it on the head commit
    - It is not dismissed
    - Its body starts with an agent prefix
  - **FR:mine.reviewed.report** (P1): Queue MUST count a report record for the head commit as an agent review
- **FR:mine.autopilot** (P1): Queue MUST drop the owner's own Autopilot PR
- **FR:mine.ask** (P1): Queue MUST drop a PR whose only signal is the attention label with no written ask
- **FR:mine.owner** (P1): Queue MUST drop a PR that has no action for the owner
  > - @req FR:list.action.set
- **FR:mine.other** (P1): Queue MUST drop a PR whose holder is `reviewer`

### FR:hidden: See why a PR is hidden

Project Maintainer needs to see why a PR is missing from the queue so that a missing PR is a known count, not a mystery.

- **FR:hidden.live** (P2): Queue MUST list a PR that awaits live validation apart from the ranked rows
- **FR:hidden.stalled** (P2): Queue MUST count a PR as stalled when no agent works on it and no agent report covers it
  - Stalled PRs have holder `none` and a failing check, a merge conflict, or a thread that waits for a reply
- **FR:hidden.count** (P2): Queue MUST count every PR read and not shown as hidden, stalled PRs included
- **FR:hidden.unread** (P2): Queue MUST count apart the hidden PRs whose head read failed, in `unread`
  - Reader marks that PR when its head read fails for a reason other than a rate limit

### FR:policy: Set my own rules

Project Maintainer needs to set their own owners, minutes, and agent prefixes so that the queue follows their way of working and no code names a person or org.

- **FR:policy.@config** (P1): Interface: `queue.*` keys in Genesis config, or in the file named by `--config`
- **FR:policy.defaults** (P1): Policy MUST fall back to defaults that name no org or person
  - **FR:policy.defaults.minutes** (P2): Policy MUST default minutes to autopilot 1, publish 2, approve 3, signoff 5, decide 5, validate 10
  - **FR:policy.defaults.rate** (P1): Policy MUST default the rate to 20 changed spec lines per minute, set by `queue.spec-lines-per-minute`
  - **FR:policy.defaults.prefixes** (P2): Policy MUST default the agent prefixes to `🤖 [AI]` and `⚛️ [Catalyst]`
- **FR:policy.minutes** (P1): Policy MUST set owner minutes to the action minutes plus changed spec lines divided by the rate, rounded down
  - **FR:policy.minutes.lines** (P1): Policy MUST count the added and deleted lines of files under `.xe/`, files named `spec.md`, and markdown files under `docs/`
- **FR:policy.projects** (P2): Policy MUST group repos into named, ordered projects

### FR:trust: Trust the queue

Project Maintainer needs the queue to read GitHub with their own sign-in and to say when it cannot so that no token leaks and a missing queue is never a silent failure.

- **FR:trust.auth** (P1): Reader MUST take the token from `GITHUB_TOKEN`, then `gh auth token`
  - **FR:trust.auth.private** (P1): Reader MUST keep the token inside its module
    - **FR:trust.auth.private.output** (P1): Reader MUST omit the token from all output
  - **FR:trust.auth.missing** (P2): Reader MUST tell the owner to set `GITHUB_TOKEN` or run `gh auth login` when it finds no token
- **FR:trust.limit** (P1): Reader MUST stop at once when GitHub says the rate limit is used up
  - **FR:trust.limit.retry** (P1): Reader MUST give up on a rate-limited read without a second try
  - **FR:trust.limit.reset** (P1): Reader MUST report when the quota resets
    - Source: `Retry-After` (seconds or a date), then `X-RateLimit-Reset`; a quarter hour from now when neither is sent

## Data Model

- **FR:$queue-list** (P1): **`QueueList`** — The contract every reader prints as is.
  - `v` (number) — Schema version, `1`
  - `at` (string) — Read time, ISO 8601
  - `user` (string) — Owner login
  - `rows` (@req FR:$queue-row) — Ordered rows
  - `pendingLive` (string[]) — PR urls that need live validation
  - `stalled` (number) — PRs that wait on an agent and have none
  - `hidden` (number) — PRs read and not shown, stalled PRs included
  - `unread` (number, optional) — Hidden PRs whose head read failed; omitted when none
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
- **FR:arch.adapter** (P1): Source MUST reach Genesis only through the `src/genesis.ts` adapter file
  - **FR:arch.adapter.surface** (P2): Adapter MUST export only the config, logging, error, and i18n pieces the package uses
- **FR:arch.read.page** (P1): Reader MUST page the search past 50 PRs
  - **FR:arch.read.page.serial** (P1): Reader MUST send search requests one at a time
- **FR:arch.read.window** (P1): Reader MUST read each list of a PR to its end
  - Lists: reviews, comments, review threads, and changed files
  - **FR:arch.read.window.search** (P1): Reader MUST fail with a message when one search matches more PRs than GitHub returns
- **FR:arch.read.ci** (P2): Reader MUST fetch CI results apart from the PR search
- **FR:arch.read.retry** (P2): Reader MUST retry a read that GitHub answers with status 502, 503, or 504, up to twice
- **FR:arch.read.light** (P1): Reader MUST read every PR through REST in a light first pass
  - **FR:arch.read.light.detail** (P1): Reader MUST fetch threads, comments, files, and CI only for the PRs the caller keeps
  - **FR:arch.read.light.scope** (P2): Reader MUST limit the authored and review-requested searches to the owners when owners are set
  - **FR:arch.read.light.degrade** (P1): Reader MUST show a PR as hidden when its head read fails for a reason other than a rate limit
- **FR:arch.read.cond** (P1): Reader MUST send `If-None-Match` with the stored `ETag` on a REST read it made before
  - **FR:arch.read.cond.reuse** (P1): Reader MUST reuse the stored answer when GitHub replies `304`
  - **FR:arch.read.cond.store** (P2): Reader MUST store each `ETag` with its answer until the process ends
- **FR:arch.read.limit.signal** (P1): Reader MUST treat any of these as a rate limit:
  - Status 429
  - Status 403 with no quota left, a `Retry-After`, or a secondary-limit message
  - A GraphQL rate limit error

## External Dependencies

- GitHub GraphQL and REST APIs
- Genesis config-settings
