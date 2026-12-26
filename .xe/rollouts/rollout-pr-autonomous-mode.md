---
features: [pull-request-workflow]
status: in-progress
created: 2026-12-25
last_updated: 2026-12-25
---

<!-- markdownlint-disable no-duplicate-heading -->

# Rollout: pr-autonomous-mode

Run 2 for PR 457: `autonomous` on pr-loop, the Reactor question block, and generic driver mode. Run 1 shipped unattended `autonomous` for sweep, update, and review.

## Active State

**Model**: Escalation block = `REACTOR-QUESTION` line + `json reactor-question` fence. `CATALYST_DRIVER` env (any name) turns on `actions/pr-driver.md`.

**Decisions**:

- Kept Reactor's block shape, added `id` and `pr` — rejected a Catalyst-named block
- Driver mode skips the merge step itself — rejected passing `--skip-merge`

**Open**: None

**Next**: Close out: audit, remove this rollout, commit, push to PR 457.

**Pins**:

- `src/resources/playbooks/actions/pr-autonomous.md` — block format
- `src/resources/playbooks/actions/pr-driver.md` — driver rules

**Assumptions**:

- PR 448 stays open

## Overview

Extra scope from the coordinator on the same PR: pr-loop accepts `autonomous`, escalation uses Reactor's shape, and a generic `CATALYST_DRIVER` hook.

## Run 2: Loop, Reactor block, driver mode

> **Execute**: `/catalyst:change pull-request-workflow — loop autonomous arg, Reactor question block, driver env`

### Features

#### pull-request-workflow

- [x] Spec: `FR:driver`, loop FRs, Reactor-shaped `FR:autonomous.schema`
- [x] Tests first, then `actions/pr-driver.md`, playbooks, skills

### Post-implementation

- [ ] Present work for review

## Notes

- Run 2 first ran without this file; Catalyst steps were rerun after the coordinator flagged it.
- `--skip-merge` remains in update, review, and loop playbooks by their own FRs (`FR:update.skip-merge`, `FR:review.skip-merge`, `FR:loop.skip-merge`, `FR:loop.label.reconcile`); not changed.

## Final Review

- [ ] Confirm all runs complete
- [ ] Clean up temporary files and this rollout plan
- [ ] Close out — commit, PR
