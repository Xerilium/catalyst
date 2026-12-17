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

Project Maintainer needs a saved action run on its PR so that approval, Autopilot, and sweep happen safely without a manual step.

- **FR:run.@cli** (P1): Interface: `catalyst pr act <number> <action> [--json]`, run from the PR's repo checkout
- **FR:run.input** (P1): Input: the PR number and one action from `done`, `review`, `approve`, `autopilot`, or `sweep`
- **FR:run.gate** (P1): Command MUST pass the PR through every quality gate before it acts
  - **FR:run.gate.head** (P1): Command MUST read the PR's current head and stop `approve`, `autopilot`, and `sweep` when the report is stale
  - **FR:run.gate.report** (P1): Command MUST stop an `approve` when the PR has no report
  - **FR:run.gate.checks** (P2): Command MUST stop an `approve` when a required check fails
  - **FR:run.gate.verdict** (P1): Command MUST stop an `approve` unless the report verdict is `approve`
  - **FR:run.gate.focus** (P2): Command MUST refuse `autopilot` in a repo the policy marks `focus`
- **FR:run.approve** (P1): Command MUST submit the owner's approval for `approve`
- **FR:run.autopilot** (P1): Command MUST add the Autopilot label and then run the sweep for `autopilot`
  > - @req FR:pull-request-workflow/sweep
- **FR:run.sweep** (P1): Command MUST run the PR sweep for `sweep`
- **FR:run.review** (P2): Command MUST run the PR review and save its report for `review`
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
