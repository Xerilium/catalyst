---
id: reactor/actions
title: Reactor Actions
description: Saves the owner's per-PR actions and comments and hands them to the repo's own playbooks to run.
dependencies:
  - cli-pr-actions
  - reactor/queue-feed
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor Actions

## Purpose

Let the owner decide in one click and leave the work to AI, with every action saved, visible, and run through the same quality gates.

## Scenarios

### FR:set: Set an action on a PR

Project Maintainer needs to mark what should happen to a PR so that the board shows it and AI does it.

- **FR:set.@http** (P1): Interface: HTTP on the loopback address
  > - @req FR:reactor/queue-feed/fresh.@http
  - **FR:set.@http.list** (P1): `GET /api/actions`
  - **FR:set.@http.put** (P1): `PUT /api/actions/{owner}/{repo}/{number}` with one action
  - **FR:set.@http.clear** (P1): `DELETE /api/actions/{owner}/{repo}/{number}`
- **FR:set.input** (P1): Action (@req FR:$pr-action) — one per PR
- **FR:set.one** (P1): Host MUST keep at most one action per PR
- **FR:set.kinds** (P1): Host MUST accept these actions:
  - `done`: the owner did it; AI refreshes the row and clears the action
  - `review`: the owner waits for the AI review; AI runs the PR review and clears the action
  - `snooze`: hide the PR until the coming Monday at 00:00 local time
  - `approve`: AI submits the owner's approval and clears the action
  - `autopilot`: AI adds the Autopilot label, then sweeps the PR
  - `sweep`: AI sweeps the PR and clears the action
  - `live`: move the PR to Needs live test until cleared; the PR waits in Pending AI action until a server runs
  - `refresh`: the row is stale; AI re-verifies the PR live, fixes its group and data, and clears the action
  - `assist`: AI does whatever the row needs from the owner, or hands it to a subagent, and clears the action
  - `blocker`, `priority`, `stretch`: AI adds the release label and moves the PR to the latest release milestone; the PR waits in Pending AI action until done
  - The kinds sit in this order: the owner kinds, `live`, `refresh`, the release kinds, then `assist`
  - **FR:set.kinds.focus** (P2): Host MUST refuse `autopilot` for a PR in a `queue.focus` repo
  - **FR:set.kinds.release** (P2): Host MUST refuse `blocker`, `priority`, and `stretch` for a PR outside a `queue.release-repos` repo
    > - @req FR:reactor/queue/policy.release
  - **FR:set.kinds.release.label** (P2): AI MUST add the label `Release: Blocker ⛔`, `Release: Priority ⭐`, or `Release: Stretch 🍒` for the set action
  - **FR:set.kinds.release.milestone** (P2): AI MUST set the PR milestone to the nearest open version milestone of the repo
  - **FR:set.kinds.text** (P3): Host MUST give each kind a one-line description, such as `Done: I did it, refresh the row`
  - **FR:set.kinds.snooze** (P1): Host MUST expire a snooze at its `until` time, with no owner step
- **FR:set.store** (P1): Host MUST save every action to a file in the user's Catalyst folder
  - **FR:set.store.atomic** (P2): Host MUST write the file atomically
  - **FR:set.store.shape** (P2): Host MUST ignore a saved action that is not an action

### FR:comment: Leave an instruction on a PR

Project Maintainer needs to leave a note on a PR so that AI acts on it as an instruction.

- **FR:comment.@http** (P1): Interface: `PUT` and `DELETE` on `/api/comments/{owner}/{repo}/{number}`
- **FR:comment.input** (P1): Comment (@req FR:$pr-comment) — one per PR
- **FR:comment.coexist** (P2): Host MUST keep a comment and an action on one PR together
- **FR:comment.pending** (P1): Host MUST report a PR with a comment as having an action pending
- **FR:comment.edit** (P2): Host MUST replace the comment on a second `PUT` and remove it on `DELETE`
- **FR:comment.instruction** (P1): AI MUST treat the comment text as an instruction and clear it when done
  > - @req FR:cli-pr-actions/run.gate

### FR:run: Run my actions

Project Maintainer needs to say "run actions" once so that AI does every saved action through the quality gates.

- **FR:run.@http** (P1): Interface: `POST /api/actions/run`
- **FR:run.list** (P1): Host MUST list every `approve` and `autopilot` action to the owner before it runs any of them
  - The owner's go covers the listed set only
- **FR:run.execute** (P1): Host MUST run each action with the Catalyst CLI in that PR's own repo checkout
  > - @req FR:cli-pr-actions/run.@cli
- **FR:run.checkout** (P2): Host MUST find a PR's checkout at `queue.checkouts/{repo name}`, default `~/dev`, and fail that action when the folder is missing
- **FR:run.auto** (P2): Host MUST run a saved action as soon as the owner sets it, except `approve` and `autopilot`
  - `approve` and `autopilot` wait for the go of `FR:run.list`
- **FR:run.manual** (P2): Host MUST keep `refresh` and `assist` actions, and comments, for the AI to process, and report their keys as skipped
- **FR:run.clear** (P1): Host MUST clear an action only after its command succeeds
- **FR:run.report** (P2): Host MUST keep a failed action and show the failure beside it

## Data Model

- **FR:$pr-action** (P1): **`PrAction`** — What the owner set on one PR.
  - `key` (string) — `owner/repo#n`
  - `kind` (string) — From `FR:set.kinds`
  - `at` (string) — Set time, ISO 8601
  - `until` (string, optional) — Snooze end, ISO 8601
  - `error` (string, optional) — Why the last run failed
- **FR:$pr-comment** (P1): **`PrComment`** — The owner's note on one PR.
  - `key` (string) — `owner/repo#n`
  - `text` (string) — The instruction
  - `at` (string) — Save time, ISO 8601

## Architecture Constraints

None

## External Dependencies

None
