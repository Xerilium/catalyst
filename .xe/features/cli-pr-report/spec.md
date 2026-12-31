---
id: cli-pr-report
title: CLI PR Report
description: CLI command that records what an AI review found about one pull request, bound to the head commit.
dependencies:
  - cli-engine
---

<!-- markdownlint-disable single-title -->

# Feature: CLI PR Report

## Purpose

Give AI one place to leave what it found about a pull request, so the owner and every tool read the same verdict and ask.

## Scenarios

### FR:report: Record a PR report

AI Agent needs to record a review result for one PR so that the owner sees one verdict and one ask without rereading the PR.

- **FR:report.@cli** (P1): Interface: `catalyst pr report <number> [--set <file>] [--json]`
- **FR:report.input** (P1): Input: the PR number, run from the PR's repo checkout
  - **FR:report.input.record** (P1): Record — one per PR, keyed by `owner/repo#n`, read from the JSON file `--set` names
    > - @req FR:$pr-report
- **FR:report.head** (P1): Command MUST bind each record to the PR's current head commit
- **FR:report.stale** (P1): Command MUST report a record whose head differs from the current head as stale
- **FR:report.store** (P1): Command MUST save records to one file in the user's Catalyst folder
  - **FR:report.store.atomic** (P2): Command MUST write the file atomically
  - **FR:report.store.other** (P2): Command MUST leave the records of other PRs unchanged
  - **FR:report.store.corrupt** (P1): Command MUST stop, and leave the file as it is, when the file exists and cannot be read as records
- **FR:report.words** (P2): Command MUST reject a record field that exceeds its word limit
- **FR:report.print** (P2): Command MUST print the record, or `{}` when none exists, when `--set` is absent
- **FR:report.exit** (P1): Command MUST exit non-zero with a message when the PR or the record is invalid
  > - @req FR:cli-engine/exit.codes

## Data Model

- **FR:$pr-report** (P1): **`PrReport`** — What an AI review found about one PR.
  - `verdict` (string) — `approve` or `changes`
  - `why` (string, optional) — Reason for the verdict, under 20 words
  - `items` (string[], optional) — Unposted review items, each under 10 words
  - `context`, `problem`, `proposal` (string, optional) — Decision text, each under 20 words
  - `ask` (string, optional) — The one question for the owner
  - `steps` (string[], optional) — Live test steps, each under 10 words
  - `server` (string, optional) — Link of a running test server
  - `holder` (string, optional) — Who holds the PR
  - `eta` (string, optional) — Review ETA, ISO 8601
  - `group` (string, optional) — A group the report forces
  - `answered` (boolean, optional) — The owner answered the ask
  - `headSha` (string) — Head commit the record covers

## Architecture Constraints

None

## External Dependencies

None
