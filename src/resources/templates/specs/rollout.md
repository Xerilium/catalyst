---
features: [{ feature-ids }]
status: in-progress
created: { date }
last_updated: { date }
---

<!-- markdownlint-disable no-duplicate-heading -->

# Rollout: {rollout-id}

> [INSTRUCTIONS]
> Tracks work for one or more features so it resumes after a context reset. Deleted when complete. You may commit it on the pull request branch; remove it before the pull request merges. Optional frontmatter `keep_until: YYYY-MM-DD` keeps it on the default branch through that date.
>
> **Multi-run model**: A rollout tracks state across runs; it does not execute them. Each `## Run N` is one playbook invocation (`/catalyst:create`, `/catalyst:change`, etc.). The next run starts fresh via `/catalyst:rollout` or its command.

## Active State

> [INSTRUCTIONS]
> Current-state snapshot for resume. OVERWRITE in full at every STOP gate; NEVER append history (use Notes). A successor reads ONLY this block plus tasks to act. Keep each field terse.
>
> The standard per-PR state, which other tools may read. Readers tolerate missing fields, `None` values, unknown fields, and free-form text.

**Model**: {mental model landed this session, not yet in spec — e.g. "Phase 0 owns resume routing; phases walk forward"}

**Decisions**: {load-bearing decisions made this session, not yet in design-decisions.md}

- {decision} — {rejected alternative}

**Open**: {questions awaiting user answer, or flagged unresolved}

- {question}

**Next**: {literal imperative — e.g. "Run npm test -- orchestration.test.ts; if green, present review"}

**Pins**: {file:line-range references for load-bearing code}

- `path/to/file:L1-L10` — {short anchor}

**Assumptions**: {things treated as true this session without verification}

- {assumption}

## Overview

> [INSTRUCTIONS]
> Describe what this rollout accomplishes. Include enough context that a new run can pick up without re-reading the full conversation history.

## Run 1: {name}

> **Execute**: `/catalyst:{create|change|fix|explore} {feature-id} — {brief what this run does}`
>
> [INSTRUCTIONS] One run per playbook execution. Add `## Run N` sections before Final Review for multi-run rollouts. Update `> **Execute**:` with the actual command, args, and a brief description — `/catalyst:rollout` reads it directly to execute this run.

### Pre-implementation

> [INSTRUCTIONS]
> Tasks before feature implementation. Delete if none.

- [ ] Task

### Features

> [INSTRUCTIONS]
> Tasks grouped by feature under `#### {feature-id}` sub-headings in dependency order. Mark completed tasks `[x]`. Concurrent tasks nest under a `- 🔀 Execute in parallel:` label; ordered chains nest under `- 🔗 Execute in sequence:` inside a `🔀` group. Multiple `🔀` groups MAY share a level.

#### {feature-id}

- [ ] Task 1
- 🔀 Execute in parallel:
  - [ ] Task 2 (depends on 1)
  - [ ] Task 3 (depends on 1)
- [ ] Task 4 (depends on 2 and 3)
- 🔀 Execute in parallel:
  - 🔗 Execute in sequence:
    - [ ] Task 5 (depends on 4)
    - [ ] Task 6 (depends on 5)
  - [ ] Task 7 (depends on 4)

### Post-implementation

> [INSTRUCTIONS]
> Tasks after feature implementation (cleanup, validation).

- [ ] Present work for review
- [ ] Route external issues discovered during implementation

## Notes

> [INSTRUCTIONS]
> Design decisions, blockers, constraints, and resumption context for the entire rollout. Append new notes — do not overwrite.

## Final Review

> [INSTRUCTIONS]
> AI checkpoint — execute these tasks (not just verify) when ALL runs are done. If additional runs are needed, add them above this section. Scan all run sections for unchecked tasks or unresolved blockers before proceeding.

- [ ] Confirm all runs complete — no unchecked tasks, no unresolved blockers in Notes
- [ ] Clean up temporary files and this rollout plan
- [ ] Close out — commit, PR, or defer
