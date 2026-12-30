# Audit Workflow Completeness

Verify the source context is satisfied before closure proceeds. Identify gaps and route them — do not fix them in-place; fixes happen in the calling playbook.

‼️ Write for **Plain Language**: like a human explaining it to a teammate

## Inputs

- `rollout-id` (optional): In-progress rollout ID; rollout file at `.xe/rollouts/rollout-{rollout-id}.md`
- `source-context` (required when `rollout-id` is omitted): The original request, issue, or invocation description the work must satisfy

‼️ **Rollout-less callers** — single-pass playbooks that never create a rollout (e.g. `start-initialization.md`) — MUST omit `rollout-id` and pass `source-context`. Every rollout-derived step below carries an explicit **Rollout-less** fallback; follow it, never improvise one.

## Instructions

1. Read the source context — the rollout's explore doc, linked issue, or original request that prompted the work
   - **Rollout-less**: `source-context` IS the source context; use it as given, do not look for a rollout file
2. Verify all stated requirements are addressed in the implemented work; for each unchecked task, confirm against disk (source/tests) whether it is genuinely incomplete before flagging it
   - **Rollout-less**: no task list exists — verify against the calling playbook's phase exit criteria and success criteria instead
3. Classify each gap:
   - **Critical** (blocks closure): route back to the previous phase rather than continuing; surface to the calling playbook
   - **Non-critical** (deferrable): itemize for the review action's Remaining list
4. **Boy Scout log**: for any pre-existing issue you intend to fix during closure (rather than defer to triage), append `- Boy Scout: {what} — {why}` to the rollout's `## Notes` BEFORE the fix runs. The fix itself is the calling playbook's responsibility, not this action's.
   - **Rollout-less**: no `## Notes` to append to — return each entry to the calling playbook, which surfaces it in the review's Findings before the fix runs

## Exit Criteria

- [ ] Verify, don't assume: every unchecked task confirmed against disk (source/tests) before it counts as a gap; rollout-less, every exit/success criterion confirmed the same way
- [ ] All stated requirements verified against implemented work
- [ ] Critical gaps routed back to the prior phase (closure halted)
- [ ] Non-critical gaps itemized for review's Remaining list
- [ ] Boy Scout entries recorded before any fix runs — in the rollout's `## Notes`, or returned to the caller when rollout-less
