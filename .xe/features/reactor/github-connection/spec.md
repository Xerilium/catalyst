---
id: reactor/github-connection
title: Reactor GitHub Connection
description: Reads every open PR on the owner's own GitHub sign-in, within rate limits, and keeps the token private.
dependencies:
  - reactor/queue
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor GitHub Connection

## Purpose

Give Reactor one trusted way to read GitHub account-wide, as the owner, without a token set up by hand and without a token leaving the module.

## Scenarios

### FR:auth: Sign in with my own GitHub session

Project Maintainer needs Reactor to read GitHub as them so that no token is set up, shown, or reachable from outside.

- **FR:auth.token** (P1): Reader MUST take the token from `GITHUB_TOKEN`, then `gh auth token`
  - **FR:auth.token.private** (P1): Reader MUST keep the token inside its module
    - **FR:auth.token.private.output** (P1): Reader MUST omit the token from all output
  - **FR:auth.account** (P2): Host MUST answer the login of the signed-in account and the source of its token (`GITHUB_TOKEN` or `GitHub CLI`), the order of the sources, and which sources hold a token
    - **FR:auth.account.source** (P2): Host MUST read with the source the owner picks, falling back to the order when none is picked
    - **FR:auth.account.private** (P1): Host MUST omit the token from the answer
  - **FR:auth.token.missing** (P2): Reader MUST tell the owner to set `GITHUB_TOKEN` or run `gh auth login` when it finds no token

### FR:step: Show what the read is doing

Project Maintainer needs to see which step the read is on so that a slow first read never looks frozen.

- **FR:step.report** (P1): Reader MUST report each step to a caller callback
  - Steps: signing in, listing PRs for one owner (n of m), reading one PR (n of m), reading details of the kept PRs
  - **FR:step.report.order** (P1): Reader MUST report the steps in the order it runs them
  - **FR:step.report.none** (P2): Reader MUST read the same with no callback

### FR:limit: Know when GitHub limits me

Project Maintainer needs to see when GitHub stops reads so that a missing queue is never a silent failure.

- **FR:limit.stop** (P1): Reader MUST stop at once when GitHub says the rate limit is used up
  - **FR:limit.which** (P1): Reader MUST say which limit hit on a rate-limit error: the quota of a resource (`core`, `graphql`, `search`) or a secondary limit (a `Retry-After` header or a secondary-limit message), with the quota left when GitHub reports it
  - **FR:limit.stop.retry** (P1): Reader MUST give up on a rate-limited read without a second try
  - **FR:limit.stop.skew** (P3): Reader MUST take the gap between its clock and the Date of GitHub out of a reset time
  - **FR:limit.stop.reset** (P1): Reader MUST report when the quota resets
    - Source: `Retry-After` (seconds or a date), then `X-RateLimit-Reset`; a quarter hour from now when neither is sent
- **FR:limit.signal** (P1): Reader MUST treat any of these as a rate limit:
  - Status 429
  - Status 403 with no quota left, a `Retry-After`, or a secondary-limit message
  - A GraphQL rate limit error

### FR:read: Read every PR completely at low cost

Project Maintainer needs every open PR in scope read to the end so that no PR is missing or half-read.

- **FR:read.output** (P1): Facts — one set per PR
- **FR:read.timeout** (P1): Each request to GitHub MUST end with an error when no answer arrives in 30 seconds
  - **FR:read.bot-login** (P1): Reader MUST give the login of a bot author, reviewer, and commenter with the `[bot]` suffix whichever API answered, and MUST carry whether the PR branch is in a fork
  > - @req FR:reactor/queue/$queue-facts
- **FR:read.sources** (P2): Reader MUST gather these facts for each PR:
  - Fields, labels, reviews, and review threads from GraphQL per repo
  - Changed files from REST, to count lines under `.xe/`
  - Label events from REST, to give the age of the WIP label
  - Milestones from REST, including closed ones, for due dates
- **FR:read.page** (P1): Reader MUST page the search past 50 PRs
  - **FR:read.page.serial** (P1): Reader MUST send search requests one at a time
  - **FR:read.page.pace** (P1): Reader MUST space search requests at least 2 seconds apart
    - GitHub allows 30 search requests a minute
- **FR:read.window** (P1): Reader MUST read each list of a PR to its end
  - **FR:read.window.parallel** (P2): Reader MUST read the long lists of the PRs of one full read together, four PRs at a time
  - Lists: reviews, comments, review threads, and changed files
  - **FR:read.window.search** (P1): Reader MUST fail with a message when one search matches more PRs than GitHub returns
- **FR:read.ci** (P2): Reader MUST fetch CI results apart from the PR search
  - **FR:read.ci.batch** (P1): Reader MUST read the CI of PRs in one GraphQL request for each 20 PRs, with the check runs and commit statuses of the head commit, and MUST read a PR with more than 100 checks, or with no answer, on its own
  - **FR:read.ci.link** (P2): Reader MUST keep the link of each check run and commit status
- **FR:read.pinned** (P1): Reader MUST add every pinned PR to the refresh of the list, even when the read of its repo would not return it, in one GraphQL request with one aliased node for each PR, with its fields and the CI of its head commit
  - Pinned PRs: those the host names in `pinned`; on a manual refresh all of them, otherwise only those the read did not return
  - **FR:read.pinned.state** (P1): Reader MUST report on the list whether each pinned PR is open, merged, or closed, and MUST report none for a PR the request did not answer; a failed request MUST NOT fail the read
- **FR:read.review** (P2): Reader MUST read the review decision of each PR, so a missing required review shows
  - **FR:read.marker** (P1): The read MUST carry the GraphQL id of each review thread and its first comment, so the thread names who started it however many comments it has, and the host can resolve it
- **FR:read.retry** (P2): Reader MUST retry a read that GitHub answers with status 502, 503, or 504, up to twice
- **FR:read.light** (P1): Reader MUST read every PR through REST in a light first pass
  - **FR:read.light.detail** (P1): Reader MUST fetch threads, comments, files, and CI only for the PRs the caller keeps
  - **FR:read.light.scope** (P2): Reader MUST limit the authored and review-requested searches to the owners when owners are set in the policy file `.xe/config/reactor.json`
  - **FR:read.light.scope.repo** (P2): Reader MUST search an `owner/repo` entry of the owners with the `repo:` qualifier, and any other entry with `user:`
  - **FR:read.light.degrade** (P1): Reader MUST show a PR as hidden when its head read fails for a reason other than a rate limit
- **FR:read.cond** (P1): Reader MUST send `If-None-Match` with the stored `ETag` on a REST read it made before
  - **FR:read.cond.reuse** (P1): Reader MUST reuse the stored answer when GitHub replies `304`
  - **FR:read.cond.store** (P2): Reader MUST store each `ETag` with its answer until the process ends, at most 5,000 answers and 64 MB, the oldest going first
  - **FR:read.cond.account** (P2): Reader MUST keep each stored answer for the sign-in that read it, so another account never gets the first account's answer
  - **FR:read.cond.count** (P2): Reader MUST count the requests of a read and those GitHub answered `304`, and give both counts to the host for its log
  - **FR:read.base** (P3): The host MUST send its GitHub API calls to a fake on this machine when `REACTOR_GITHUB_API` names a loopback address, and MUST ignore any other value, so a token never goes to another host
  - **FR:read.pace.adaptive** (P1): Reader MUST wait between searches only when under 30 percent of the quota of that resource is left, when the quota is not yet known, or for ten minutes after a secondary limit or Retry-After, and MUST give the reset time from Retry-After
  - **FR:poll.view.first** (P2): Reader MUST read the repos of the PRs in view before the other repos
  - **FR:read.window.files** (P3): Reader MUST read at most 1000 files of one PR
  - **FR:read.progress.prs** (P2): The read step MUST count the PRs read so far of the PRs to read, and not the groups of repos
  - **FR:read.gone.notice** (P2): Host MUST tell the owner once, in History, that a repo named in full can no longer be seen, with the cause GitHub gives, MUST keep it in the repos it reads and in a quiet list marked No longer visible, and MUST ask about it again only after the sign-in changes or the owner asks
  - **FR:read.gone.readd** (P2): Host MUST ask about a listed repo again on request, and take it off the list when GitHub shows it
  - **FR:read.gone.remove** (P2): Host MUST remove a listed repo from the repos it reads only when the owner asks
  - **FR:read.gone.keep** (P2): Host MUST ask about a listed repo again after the sign-in changed
  - **FR:read.moved** (P2): Host MUST map the saved name of a repo that GitHub moved to its new name, and tell the owner once
  - **FR:read.gone.repo** (P2): Reader MUST treat a repo that GitHub answers as not found as having no open PR, so its PRs leave the board, and MUST keep the PRs of a repo that failed in any other way
  - **FR:read.gone** (P2): Host MUST read the other PRs of a batch when one PR is gone or blocked, and MUST still fail the read on any other error
  - **FR:read.concurrency** (P2): Reader MUST send the groups of one summary read and of one CI read together, keep at most four requests of one client in flight, halve that on a 5xx answer, and raise it again after eight clean answers
  - **FR:read.time** (P2): Reader MUST also give the host the time spent in requests, the time spent waiting for a search slot, the count of retries, and the slowest request by its path, so the log of a slow read names its cause
- **FR:read.autopilot** (P2): Reader MUST find which repos of a read have the Autopilot label defined, with one batched GraphQL request for all the repos that have no fresh answer
  > - @req FR:reactor/queue/groups.autopilot.repo
  - **FR:read.autopilot.cache** (P2): Reader MUST keep the answer of each repo in memory for 10 minutes, and MUST NOT ask again for a repo with a fresh answer
  - **FR:read.autopilot.unknown** (P2): Reader MUST count a repo as having the label when the request fails (a rate limit excepted, see `FR:read.labels.limit`) or gives no answer for that repo, and MUST NOT keep that answer
  - **FR:read.autopilot.set** (P2): Reader MUST let the host mark a repo as having the label, so a repo where the owner just added it reads as available at once
- **FR:read.labels** (P2): Reader MUST find which of the action labels `Needs: Live test`, `Release: Blocker`, `Release: Priority`, and `Release: Stretch` each repo of a read has defined, in either label style, with one batched GraphQL request for all the repos that have no fresh answer
  > - @req FR:reactor/queue/rows.labels
  - **FR:read.labels.cache** (P2): Reader MUST keep the answer of each repo in memory for 10 minutes, and MUST NOT ask again for a repo with a fresh answer
  - **FR:read.labels.unknown** (P2): Reader MUST give no answer for a repo when the request fails or gives no answer for it, and MUST NOT keep that answer
  - **FR:read.labels.limit** (P2): Reader MUST pass a rate limit on a label or Autopilot request up to the read, so the hold stops the read, and MUST NOT treat it as an empty answer

### FR:poll: See every change without spending the quota

Project Maintainer needs Reactor to see every update in every repo it reads so that no PR goes stale, without per-PR reads that use up the GitHub quota.

- **FR:poll.repo** (P1): Reader MUST read the open PRs of up to 4 repos in one batched GraphQL request
  - Fields: updated time, head, draft, mergeable, review decision, labels, unresolved thread count, and CI rollup state
  - **FR:poll.repo.page** (P1): Reader MUST page a repo past 100 open PRs
- **FR:poll.changed** (P1): Reader MUST read full facts and CI only for PRs whose fields changed since the last read
  - **FR:poll.changed.closed** (P1): Reader MUST drop a PR that is no longer open in its repo
- **FR:poll.mass** (P1): Reader MUST read the open PRs of all due repos with one GraphQL search for each group of repos, 100 PRs a page, and with no per-repo check, when 12 or more repos are due; a group with more than 1000 PRs goes to the per-repo summary
- **FR:poll.gate** (P1): Reader MUST check a due repo first with one conditional REST read of its most recently updated PR
  - **FR:poll.gate.skip** (P1): Reader MUST skip the GraphQL read of a repo on a `304` when none of these hold:
    - CI runs on a PR of the repo
    - The max interval passed since its last GraphQL read
- **FR:poll.discover** (P2): Reader MUST search for repos with open PRs once each discovery interval and on each manual refresh
  - **FR:poll.discover.graphql** (P1): Reader MUST run the discovery by GraphQL search, 100 PRs a page, and never by REST search, whose limit of 30 requests a minute one discovery of this size used up
  - **FR:poll.discover.after** (P1): Reader MUST run a discovery that is due after the read it came with ends, and not before it, when it knows repos already, so a board read never waits for it; a first read and a manual refresh MUST wait for it
- **FR:poll.due** (P1): Reader MUST read only the repos whose next check is due
  - **FR:poll.due.ci** (P1): Reader MUST check a repo with running CI at the expected finish of its earliest running check
    - Expected finish: start of the check plus its learned duration in that repo; 10 minutes when none is learned
    - Never sooner than the fast floor
    - **FR:poll.due.ci.late** (P2): Reader MUST check a late check again after half its delay, from the fast floor up to 5 minutes
  - **FR:poll.due.idle** (P1): Reader MUST check a repo at the start interval after a change, then climb the ladder one quiet check at a time
    - Ladder: 1 check at 5 minutes (the start interval), 2 at 15 minutes, 3 at 30 minutes, 4 at 45 minutes, then the max interval (60 minutes) for good
  - **FR:poll.due.never** (P1): Reader MUST keep checking each repo at the max interval, and never stop
    - Rationale: A stopped poll misses updates after a long quiet time or a sleep
  - **FR:poll.due.quiet** (P2): Reader MUST skip to the rung near a quarter of the median time between changes of a repo
    - From the second check after a change, with 3 or more learned gaps
    - **FR:poll.due.quiet.keep** (P2): Host MUST keep the learned gaps in the cache folder across restarts
  - **FR:poll.due.active** (P1): Reader MUST check a repo at the start interval or sooner while a PR has CI or an agent running
  - **FR:poll.due.jitter** (P2): Reader MUST move each next check by up to 10% at random
    - Rationale: Repos then do not all read at once
  - **FR:poll.due.config** (P2): Host MUST take the timing from the policy file, with these defaults:
    - `queue.poll.fast-floor`: 30 seconds
    - `queue.poll.idle`: 5 minutes, the start interval
    - `queue.poll.max`: 60 minutes
    - `queue.poll.discover`: 10 minutes
- **FR:poll.learn** (P2): Reader MUST learn how long each check takes in each repo from completed check runs
  - **FR:poll.runtime** (P2): Reader MUST learn per repo the average and the 80th percentile of its CI run time from the learned check times, at most once a day, keep them in the cache folder, use the 80th percentile for a pending check with no learned time of its own, and report each change; a change passes the owner's `queue.poll.runtimeChangePct` (default 30) to notify
  - **FR:poll.learn.keep** (P2): Host MUST keep the learned durations in the cache folder across restarts
- **FR:poll.budget** (P1): Reader MUST track the remaining quota of each GitHub rate-limit resource from each answer
  - **FR:poll.budget.guard** (P1): Reader MUST defer a scheduled repo read to the quota reset when less than 10% of its quota remains
- **FR:poll.wake** (P1): Host MUST read again by itself at the earliest next check of any repo, or at the quota reset while the quota holds the reads, and wait at least 5 seconds
  - ~~**FR:poll.quiet**~~: [deprecated: FR:poll.wake] Host MUST read nothing on its own timer while no window has focus and Auto-sweep is off, and MUST read what is due at once when a window gets focus
- **FR:poll.start** (P1): Host MUST NOT read every PR again at start: it shows the saved queue at once and asks GitHub only what a saved ETag, a saved summary, or a due time says may have changed
  - **FR:poll.start.etags** (P1): Host MUST keep the ETag and answer of each REST read in the cache folder across restarts, so a repeat read is a conditional request that costs no quota when GitHub answers 304
  - **FR:poll.start.state** (P1): Host MUST keep the facts of each open PR, the next check of each repo, and the time of the last search in the cache folder, and at start MUST read only the repos that are due; repos that are overdue at start MUST be spread over 60 seconds, so a relaunch loop reads little
  - **FR:poll.start.budget** (P1): Host MUST keep the last quota headroom of each resource and its reset time; a quota that is still low at start holds the scheduled reads until its reset, as in a running host
  - **FR:poll.pace** (P1): Reader MUST read at most 40 PRs in full in one read, in view first, and MUST read the rest on the next pass 15 seconds later; a quota under the reserve MUST stop the pass, and the next pass resumes it
- **FR:poll.manual** (P1): Reader MUST read every repo on a manual refresh, still batched, whatever its next check
- **FR:poll.view.scope** (P1): A manual refresh that names the PRs in view MUST poll only the repos of those PRs, in one batched read with no search, then read in full only the changed PRs, those in view first in their own call; the other repos keep their last facts and the regular poll reads them when due
- **FR:poll.view.milestone** (P1): A manual refresh of the view with milestones selected MUST also read every PR of those milestones, hidden ones too: one search for each owner and milestone, none while the quota is held; a repo found MUST join the read, and no known repo leaves
- **FR:poll.catchup** (P1): Host MUST check at once each repo not checked for the start interval when the machine wakes
  - **FR:poll.catchup.focus** (P1): Host MUST do the same when the app gets focus
  - **FR:poll.catchup.drift** (P1): Host MUST treat a timed read that fires over 2 minutes late as a wake
- **FR:poll.view** (P2): Host MUST give Monitoring the last and next check of each repo and the rate-limit budget

## Data Model

None

## Architecture Constraints

None

## External Dependencies

- GitHub GraphQL and REST APIs
- GitHub CLI (`gh`) for sign-in
