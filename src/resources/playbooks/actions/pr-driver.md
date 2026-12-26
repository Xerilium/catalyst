# Run Pull Request Commands Under a Driver

Rules for `/catalyst:pr-sweep`, `/catalyst:pr-update`, `/catalyst:pr-review`, and `/catalyst:pr-loop` when an outside driver starts them. Works for any driver name.

‼️ Write for **Plain Language**: like a human explaining it to a teammate

## Inputs

- `CATALYST_DRIVER` (env): the driver's name. Read it with `printenv CATALYST_DRIVER`. Skip this action when empty or unset.
- `CATALYST_DRIVER_TRAILER` (env, optional): one full git trailer line. Read it with `printenv CATALYST_DRIVER_TRAILER`.

Write `{DRIVER}` for the driver name in upper case, with each run of characters other than letters and digits replaced by `-`. Never branch on a specific driver name.

## Instructions

### 1. The driver owns labels and merging

- Skip the sweep's Phase 2 (the WIP label: stale cleanup, filter, start, finish)
- Skip the reconcile and merge step, `npx catalyst pr {pr-number}`, in every playbook. Never use `--skip-merge` to skip it.

### 2. Commits

Add `CATALYST_DRIVER_TRAILER`, when set, to the `extra-trailers` of every `workflow-commit.md` call.

### 3. Report

Write the report's sections under the headings `Decisions`, `Open threads`, and `Suggested tasks`.

- `Decisions`: each choice made on a safe default, one line each
- `Open threads`: each review thread still open, with its link
- `Suggested tasks`: work outside this PR worth doing

Then write these lines, before any escalation block:

- `{DRIVER}-FOLLOWUP: {task}`: one per suggested task, one line each
- `{DRIVER}-BLOCKED-BY: {pr-number or url}`: one per PR or issue that blocks this PR

The escalation block stays the last thing in the report.

## Exit Criteria

- [ ] No WIP label step and no `npx catalyst pr` run
- [ ] Every commit carries the driver trailer when set
- [ ] Report has the three headings, one FOLLOWUP line per suggested task, and one BLOCKED-BY line per blocker
- [ ] Escalation block, when present, is still last
