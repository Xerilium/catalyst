---
id: cli-pr-actions
title: CLI PR Actions
description: CLI command that runs one saved owner action on a pull request through quality gates.
dependencies:
  - cli-engine
  - cli-pr-report
  - pull-request-workflow
---

<!-- markdownlint-disable single-title -->

# Feature: CLI PR Actions

## Purpose

Turn a saved owner decision into a finished step on one PR, always through the same quality gates, so that a PR needs no hand work once the owner decides.

## Scenarios

### FR:run: Run one PR action

Project Maintainer needs a saved action run on its PR so that `done` and `approve` finish safely, and `review`, `sweep`, and `autopilot` name the command to run.

- **FR:run.@cli** (P1): Interface: `catalyst pr act <number> <action> [--json]`, run from the PR's repo checkout
- **FR:run.input** (P1): Input: the PR number and one action from `done`, `review`, `approve`, `autopilot`, or `sweep`
- **FR:run.gate** (P1): Command MUST pass the PR through every quality gate before it acts
  - **FR:run.gate.head** (P1): Command MUST read the PR's current head and stop `approve`, `autopilot`, and `sweep` when the report is stale
  - **FR:run.gate.report** (P1): Command MUST stop an `approve` when the PR has no report
  - **FR:run.gate.checks** (P2): Command MUST stop an `approve` when a required check fails
    - Only an answer of no required checks passes; any other failure to read the checks MUST stop the `approve`
  - **FR:run.gate.verdict** (P1): Command MUST stop an `approve` unless the report verdict is `approve`
  - **FR:run.gate.focus** (P2): Command MUST refuse `autopilot` in a repo the policy marks `focus`
- **FR:run.approve** (P1): Command MUST submit the owner's approval for `approve`
- **FR:run.agent** (P1): The PR sweep and the PR review are agent commands that the CLI cannot run, so Command MUST stop before any change and name what to run
- **FR:run.autopilot** (P1): Command MUST stop `autopilot` with the label command and the sweep command
  > - @req FR:pull-request-workflow/sweep
- **FR:run.sweep** (P1): Command MUST stop `sweep` and name the sweep command
- **FR:run.review** (P2): Command MUST stop `review` and name the review command
  > - @req FR:cli-pr-report/report.@cli
- **FR:run.done** (P2): Command MUST refresh the PR's facts and report for `done`
  - Refresh drops a report that does not cover the current head
- **FR:run.merge** (P1): Command MUST NOT merge a PR
- **FR:run.output** (P1): Output: one result line per run, or JSON when `--json` is set
- **FR:run.exit** (P1): Command MUST exit non-zero when any gate or step fails
  > - @req FR:cli-engine/exit.codes

## Data Model

None

## Architecture Constraints

None

## External Dependencies

None
