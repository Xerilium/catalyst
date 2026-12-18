---
id: pr-state
title: PR State
description: One standard comment per pull request that holds the PR's working state for people and programs.
dependencies:
  - cli-engine
  - playbook-actions-git
---

<!-- markdownlint-disable single-title -->

# Feature: PR State

## Purpose

Give each pull request one shared record of its working state: decisions, open threads, the last report, follow-ups, and the session that did the work. People read it on the PR; any tool or agent reads and writes it through one documented contract, with or without a local checkout.

## Scenarios

### FR:format: State comment format

Tool author needs a documented, versioned comment format so that a program in any language can find, read, and write a PR's state without Catalyst.

- **FR:format.@doc** (P2): Interface: `docs/pr-state.md`
- **FR:format.@markdown** (P1): Interface: a PR conversation comment whose body starts with `<!-- catalyst:pr-state v={version} -->`
- **FR:format.schema** (P1): State (@req FR:$pr-state)
- **FR:format.view** (P2): Set action MUST put a human-readable view of each section below the marker
  - **FR:format.view.prefix** (P2): Set action MUST start the view with `⚛️ [Catalyst] PR state`
  - **FR:format.view.order** (P3): Set action MUST show the sections in this order: decisions, open threads, last report, follow-ups, session
- **FR:format.data** (P1): Set action MUST store the state as JSON in a hidden `<!-- catalyst:pr-state:data {json} -->` block at the end of the body
  - **FR:format.data.truth** (P1): Get and set actions MUST take the state from the data block only, never from the view
  - **FR:format.data.escape** (P1): Set action MUST escape `<` and `>` in the JSON as `<` and `>`
- **FR:format.version** (P1): Get and set actions MUST reject a state whose marker version is newer than the versions they support
- **FR:format.unknown** (P2): Set action MUST keep each unknown top-level field and section unchanged
  - **FR:format.unknown.read** (P2): Get action MUST ignore unknown fields and sections

### FR:get: Read PR state

Agent needs to read a PR's state so that it can continue the work where the last session stopped.

- **FR:get.@playbook** (P2): Interface: `src/resources/cli-commands/pr-state.yaml`, which reads when it gets no patch
  > - @req FR:cli-engine/cli.dynamic
- **FR:get.@action** (P2): Interface: `github-pr-state-get`
- **FR:get.input** (P2):
  - PR (number) — Required. PR number; primary property
  - Repository (string?) — `owner/repo`; defaults to the current repository
- **FR:get.remote** (P1): Action MUST read state through the GitHub API only
  - Rationale: Cloud sessions have no local checkout.
  > - @req FR:playbook-actions-git/common.validation
- **FR:get.find** (P1): Action MUST select the oldest comment that starts with the marker and comes from a trusted author
  - **FR:get.find.trusted** (P1): Action MUST trust only an author whose association is `OWNER`, `MEMBER`, or `COLLABORATOR`, or whose account type is `Bot`
- **FR:get.empty** (P2): Action MUST return an empty open state when the PR has no state comment
- **FR:get.closed** (P2): Action MUST report status `closed` when the PR is merged or closed
- **FR:get.output** (P2): State (@req FR:$pr-state), with the comment `id` and `url` when the comment exists
  > - @req FR:playbook-actions-git/common.result-structure

### FR:set: Write PR state

Agent needs to record what it decided, found, and left open on a PR so that the next session, person, or program can act on it.

- **FR:set.@playbook** (P2): Interface: `src/resources/cli-commands/pr-state.yaml`, which writes when it gets a patch or Close
  > - @req FR:cli-engine/cli.dynamic
- **FR:set.@action** (P2): Interface: `github-pr-state-set`
- **FR:set.input** (P2):
  - PR (number) — Required. PR number; primary property
  - Patch (@req FR:$state-patch) — The changes to apply
  - Close (boolean?) — Set status `closed`; defaults to `false`
  - Repository (string?) — `owner/repo`; defaults to the current repository
- **FR:set.remote** (P1): Action MUST write state through the GitHub API only
- **FR:set.create** (P2): Action MUST create the state comment when the PR has none
  - **FR:set.create.race** (P2): Action MUST merge its state into the older state comment when another writer created one first
    - **FR:set.create.race.pointer** (P3): Action MUST replace its own newer comment body with a link to the older comment
- **FR:set.merge** (P1): Action MUST merge the patch into the current state section by section
  - **FR:set.merge.items** (P1): Action MUST replace the list item that has the same `id`
    - **FR:set.merge.items.new** (P1): Action MUST add an item with a new `id` at the end of its section
  - **FR:set.merge.single** (P2): Action MUST replace the last report and the session as a whole
  - **FR:set.merge.keep** (P1): Action MUST leave sections the patch does not name unchanged
- **FR:set.idempotent** (P1): Action MUST NOT edit the comment when the merged state equals the current state
- **FR:set.revision** (P2): Action MUST increase `rev` by one and set `updated` on each edit
- **FR:set.concurrency** (P1): Action MUST read the comment again before it edits, and merge again when the comment changed since the first read
  - **FR:set.concurrency.verify** (P1): Action MUST read the comment after it edits and retry when its revision is not there
  - **FR:set.concurrency.retry** (P2): Action MUST stop with an error after 3 failed attempts
- **FR:set.redact** (P1): Action MUST replace secrets in every string with `[REDACTED]` before it writes
  - **FR:set.redact.shapes** (P1): Action MUST detect the secret shapes listed in `docs/pr-state.md`
    - Shapes: GitHub tokens, AWS access keys, bearer tokens, JWTs, private key blocks, `password`/`secret`/`token`/`key` assignments
  - **FR:set.redact.count** (P3): Action MUST return the number of values it redacted
- **FR:set.size** (P1): Action MUST keep the comment body at or below 60,000 characters
  - **FR:set.size.order** (P2): Action MUST shorten in this order until the body fits: last report detail, resolved threads, done follow-ups, oldest decisions
  - **FR:set.size.keep** (P1): Action MUST NOT remove the marker, the session, open threads, or open follow-ups
  - **FR:set.size.fail** (P2): Action MUST stop with an error when the body still does not fit
  - **FR:set.size.mark** (P3): Action MUST set `truncated` to the number of items it shortened or removed
- **FR:set.close** (P2): Action MUST set status `closed` when Close is set, or when the PR is merged or closed
  - **FR:set.close.keep** (P1): Action MUST NOT delete a state comment
- **FR:set.output** (P2): State (@req FR:$pr-state) as written, with the comment `id`, `url`, `changed` (boolean), and `redacted` (number)

### Non-functional Requirements

- **NFR:size** (P1): Set action MUST keep the comment under GitHub's 65,536-character comment limit
- **NFR:secrets** (P1): Action MUST NOT log the patch or the state body
  > - @req NFR:playbook-actions-git/security.no-token-logging

## Data Model

- **FR:$pr-state** (P1): **`PrState`** — The working state of one pull request.
  - `v` (int) — Format version. Allowed: 1
  - `rev` (int) — Revision; starts at 0 for an empty state
  - `status` (string) — Allowed: open, closed. Default: open
  - `updated` (string?) — ISO 8601 time of the last edit
  - `truncated` (int?) — Items shortened or removed by the last edit
  - `decisions` (StateItem[]) — Choices made on the PR, with the reason in `text`
  - `threads` (StateItem[]) — Review threads and questions; `status` open or resolved
  - `followUps` (StateItem[]) — Work left for later; `status` open or done
  - `report` (Report?) — The last report a session gave
  - `session` (Session?) — The last session that wrote the state
  - Validation: unknown fields are allowed and kept
- **FR:$state-item** (P1): **`StateItem`** — One entry in a list section.
  - `id` (string) — Stable key the caller picks, unique in its section; Validation: 1-100 characters
  - `text` (string) — Human-readable entry
  - `status` (string?) — Allowed: open, resolved, done. Default: open
  - `url` (string?) — Link to the thread, issue, or commit
- **FR:$report** (P2): **`Report`** — The last report a session gave.
  - `summary` (string) — One-line result
  - `detail` (string?) — Full report; removed first when the body is too large
  - `at` (string) — ISO 8601 time
- **FR:$session** (P1): **`Session`** — The session that wrote the state.
  - `id` (string) — Opaque session ID; never a local path, user name, or email
  - `kind` (string) — Allowed: local, cloud
  - `url` (string?) — Link to the session, when it has one
  - `at` (string) — ISO 8601 time
- **FR:$state-patch** (P1): **`StatePatch`** — The changes a caller applies.
  - `decisions`, `threads`, `followUps` (StateItem[]?) — Items to add or replace
  - `report` (Report?) — Replaces the last report
  - `session` (Session?) — Replaces the session
  - Validation: any other field replaces the same field in the state

## Architecture Constraints

- **Pure format library**: Parse, render, merge, truncate, and redact live in one I/O-free module, so tests need no `gh`.
- **No local files**: The actions and CLI command read no file in the repository and no `.xe/` context.

## External Dependencies

- **GitHub issue comments API**: [REST API endpoints for issue comments](https://docs.github.com/rest/issues/comments)
