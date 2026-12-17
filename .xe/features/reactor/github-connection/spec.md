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
  - **FR:limit.stop.retry** (P1): Reader MUST give up on a rate-limited read without a second try
  - **FR:limit.stop.reset** (P1): Reader MUST report when the quota resets
    - Source: `Retry-After` (seconds or a date), then `X-RateLimit-Reset`; a quarter hour from now when neither is sent
- **FR:limit.signal** (P1): Reader MUST treat any of these as a rate limit:
  - Status 429
  - Status 403 with no quota left, a `Retry-After`, or a secondary-limit message
  - A GraphQL rate limit error

### FR:read: Read every PR completely at low cost

Project Maintainer needs every open PR in scope read to the end so that no PR is missing or half-read.

- **FR:read.output** (P1): Facts — one set per PR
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
  - Lists: reviews, comments, review threads, and changed files
  - **FR:read.window.search** (P1): Reader MUST fail with a message when one search matches more PRs than GitHub returns
- **FR:read.ci** (P2): Reader MUST fetch CI results apart from the PR search
  - **FR:read.ci.link** (P2): Reader MUST keep the link of each check run and commit status
- **FR:read.review** (P2): Reader MUST read the review decision of each PR, so a missing required review shows
- **FR:read.retry** (P2): Reader MUST retry a read that GitHub answers with status 502, 503, or 504, up to twice
- **FR:read.light** (P1): Reader MUST read every PR through REST in a light first pass
  - **FR:read.light.detail** (P1): Reader MUST fetch threads, comments, files, and CI only for the PRs the caller keeps
  - **FR:read.light.scope** (P2): Reader MUST limit the authored and review-requested searches to the owners when owners are set in the policy file `.xe/config/reactor.json`
  - **FR:read.light.scope.repo** (P2): Reader MUST search an `owner/repo` entry of the owners with the `repo:` qualifier, and any other entry with `user:`
  - ~~**FR:read.light.focus**~~: [deprecated] Reader MUST NOT list every PR of a `queue.focus` repo
  - ~~**FR:read.light.focus.sweep**~~: [deprecated] Reader MUST read each open PR of a focus repo that a report record names, by number
  - **FR:read.light.degrade** (P1): Reader MUST show a PR as hidden when its head read fails for a reason other than a rate limit
- **FR:read.cond** (P1): Reader MUST send `If-None-Match` with the stored `ETag` on a REST read it made before
  - **FR:read.cond.reuse** (P1): Reader MUST reuse the stored answer when GitHub replies `304`
  - **FR:read.cond.store** (P2): Reader MUST store each `ETag` with its answer until the process ends
  - **FR:read.cond.account** (P2): Reader MUST keep each stored answer for the sign-in that read it, so another account never gets the first account's answer
  - **FR:read.cond.count** (P2): Reader MUST count the requests of a read and those GitHub answered `304`, and give both counts to the host for its log
- **FR:read.autopilot** (P2): Reader MUST find which repos of a read have the Autopilot label defined, with one batched GraphQL request for all the repos that have no fresh answer
  - **FR:read.autopilot.cache** (P2): Reader MUST keep the answer of each repo in memory for 10 minutes, and MUST NOT ask again for a repo with a fresh answer
  - **FR:read.autopilot.unknown** (P2): Reader MUST count a repo as having the label when the request fails or gives no answer for that repo, and MUST NOT keep that answer
  - **FR:read.autopilot.set** (P2): Reader MUST let the host mark a repo as having the label, so a repo where the owner just added it reads as available at once

## Data Model

None

## Architecture Constraints

None

## External Dependencies

- GitHub GraphQL and REST APIs
- GitHub CLI (`gh`) for sign-in
