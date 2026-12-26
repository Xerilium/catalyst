---
features: [pull-request-workflow]
status: in-progress
created: 2026-12-25
last_updated: 2026-12-25
---

<!-- markdownlint-disable no-duplicate-heading -->

# Rollout: pr-autonomous-mode

Native unattended `autonomous` mode for `/catalyst:pr-sweep`, `/catalyst:pr-update`, and `/catalyst:pr-review`. An external driver sends only the command and `autonomous`; no wrapper prompt.

## Active State

**Model**: `autonomous` on the three PR commands means unattended: never ask, safe default or escalate, end report with one machine-parseable escalation block. HOW lives in one shared action `actions/pr-autonomous.md`; the three playbooks delegate to it.

**Decisions**:

- Block = line `CATALYST-ESCALATION: {summary}` + fenced `json catalyst-escalation` JSON, last in report — keep Reactor's `REACTOR-QUESTION` name rejected (Catalyst owns the format)
- Sweep with no mode keeps today's end-of-run AUQ; only a named or configured `autonomous` is unattended — rejected silently making the default unattended (breaks attended sweeps)
- Do not touch `--skip-merge` lines owned by draft PR 448 — rejected duplicating it

**Open**: None

**Next**: Run closure (workflow-closure, autonomous): draft PR with Findings naming the exact escalation block; flag PR 448 overlap.

**Pins**:

- `.xe/features/pull-request-workflow/spec.md` — new `FR:autonomous` scenario
- `src/resources/playbooks/actions/pr-autonomous.md` — shared HOW

**Assumptions**:

- PR 448 stays open; rebase if it merges before closure
- `feature-workflow` needs no change: its `autonomous` means branch + PR creation

## Overview

Absorbs the rules block Reactor wraps around every sweep: never ask permission, report a denied command once, escalate only without a safe default, wait on queued or pending checks, and end with one exact escalation block.

## Run 1: Unattended autonomous mode

> **Execute**: `/catalyst:change pull-request-workflow — native unattended autonomous mode for pr-sweep, pr-update, pr-review`

### Features

#### pull-request-workflow

- [x] Spec: add `FR:autonomous` scenario; deprecate superseded FRs
- [x] Tests first: `@req` tests on playbooks, skills, and the escalation block example
- [x] Add action `actions/pr-autonomous.md`; wire sweep, update, review playbooks and skills

### Post-implementation

- [ ] Present work for review

## Notes

- Overlap: draft PR 448 removes `--skip-merge` from the sweep playbook and edits `sweep.lifecycle.*`, `sweep.autonomy.no-merge`. This rollout avoids those lines.
- Downstream impact: `catalyst deps pull-request-workflow --reverse` → cli-engine, cli-init, feature-workflow; no impact.

### Planning record

- **Approach**: one shared action `actions/pr-autonomous.md` holds the unattended rules and the block example; sweep, update, review playbooks add an `execution-mode` input and delegate to it; skills accept `autonomous` and `answers`.
- **Planning subagent**: none; small playbook-only change.
- **Critique**: sweep lines owned by PR 448 left alone; update/review keep `--skip-merge` lines (not in 448); old `sweep.autonomy.ask*` tests repointed to new IDs.
- **Traceability**: every `FR:autonomous.*` and the 4 new/deprecated mode FRs map to a test; no gaps.

## Final Review

- [ ] Confirm all runs complete
- [ ] Clean up temporary files and this rollout plan
- [ ] Close out — commit, PR
