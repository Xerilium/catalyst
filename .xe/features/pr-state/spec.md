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
- **FR:format.schema** (P1): State (@req FR:playbook-actions-git/$pr-state)
- **FR:format.view** (P2): Writers MUST put a human-readable view of each section below the marker
  - **FR:format.view.prefix** (P2): Writers MUST start the view with `⚛️ [Catalyst] PR state`
  - **FR:format.view.order** (P3): Writers MUST show the sections in this order: decisions, open threads, last report, follow-ups, session
- **FR:format.data** (P1): Writers MUST store the state as JSON in a hidden `<!-- catalyst:pr-state:data {json} -->` block at the end of the body
  - **FR:format.data.truth** (P1): Readers and writers MUST take the state from the data block only, never from the view
  - **FR:format.data.escape** (P1): Writers MUST escape `<` and `>` in the JSON as `<` and `>`
- **FR:format.version** (P1): Readers and writers MUST reject a state whose marker version is newer than the versions they support
- **FR:format.unknown** (P2): Writers MUST keep each unknown top-level field and section unchanged
  - **FR:format.unknown.read** (P2): Readers MUST ignore unknown fields and sections

### FR:cli: PR state command

Tool author needs one command that reads and writes PR state from any language, so that it works with or without a checkout.

- **FR:cli.@playbook** (P2): Interface: `src/resources/cli-commands/pr-state.yaml`
  > - @req FR:cli-engine/cli.dynamic
- **FR:cli.read** (P2): Command MUST read the state when it gets no patch
  > - @req FR:playbook-actions-git/github-pr-state-get.output
- **FR:cli.write** (P2): Command MUST merge the patch and write when it gets a patch
  > - @req FR:playbook-actions-git/github-pr-state-set.output
- **FR:cli.close** (P2): Command MUST close the state when its patch sets status `closed`

### FR:process: Process coverage

Team needs one state comment for every repository, with or without Catalyst, so that tools see the same record.

- **FR:process.plain** (P2): In a repository without Catalyst, the state comment MUST be the only record of the working state of a PR
- **FR:process.rollout** (P2): In a Catalyst repository, the state comment MUST link to the rollout file in the `rollout` field
  - Rationale: One owner per fact. The rollout holds the run state while work is active; the comment holds what other people and tools need to see after.
  > - @req FR:playbook-actions-git/$pr-state
  - **FR:process.rollout.nocopy** (P2): The state comment MUST NOT copy the rollout content

### Non-functional Requirements

Size and secret handling belong to the actions: see `NFR:playbook-actions-git/pr-state.size` and `NFR:playbook-actions-git/pr-state.secrets`.

## Data Model

The data model (`PrState`, `StateItem`, `Report`, `Session`, `StatePatch`) lives in `playbook-actions-git`, which owns the actions that read and write it.

## Architecture Constraints

- **Pure format library**: Parse, render, merge, truncate, and redact live in one I/O-free module, so tests need no `gh`.
- **No local files**: The actions and CLI command read no file in the repository and no `.xe/` context.

## External Dependencies

- **GitHub issue comments API**: [REST API endpoints for issue comments](https://docs.github.com/rest/issues/comments)
