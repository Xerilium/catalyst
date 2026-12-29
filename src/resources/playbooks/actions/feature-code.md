# Write Code

Implement features to make tests pass, following spec for WHAT and plan for HOW, with validation and drift protection.

## Inputs

- `feature-id`: The feature being implemented
- `execution-mode`: `interactive`, `checkpoint-review`, `spec-review`, `final-review`, or `autonomous`

## Instructions

1. Implement features to make tests pass
   - Focus only on code required for this task (YAGNI)
   - Keep changes small and scoped to single responsibility
   - When the change touches UI, ▶️ **MUST EXECUTE** @node_modules/@xerilium/catalyst/playbooks/actions/ui-consistency.md with `mode: build` before writing it and again before step 3
2. Update existing implementation/tests if behavior changes
3. Run formatting, linting, and tests per `.xe/engineering.md`
4. Run `npx catalyst traceability {feature-id}` for each feature in scope – ALL tests must pass, traceability coverage must meet requirements
5. Mark completed tasks in plan with `[x]`
   - Keep rollout plan and todo list in sync: the rollout plan is the persistent record, the todo list is the conversation view
   - If a task is blocked or the approach changes, update plan Notes section
6. If implementation forces a change in approach, execute @node_modules/@xerilium/catalyst/playbooks/actions/decision-record.md with `scope: feature` to decide whether the change belongs in design decisions and record it
7. **Never modify spec.md without user approval**
   - Requirements MAY be changed with user approval — execute @node_modules/@xerilium/catalyst/playbooks/actions/auq.md to present proposed requirement changes
   - **Never rename or remove FR/NFR IDs** without updating all `@req` references in tests and implementation
   - If a requirement cannot be met: STOP and ask the user

## Error Handling

**Implementation Failures:**

- If implementation task fails: preserve completed work, document blocker in rollout plan
- Escalate to user if blocker cannot be resolved

**Spec Changes During Implementation:**

- Stop current implementation immediately if spec becomes invalid
- Document what was completed in rollout plan
- Never deviate from approved spec without user consent

**Context/Dependency Issues:**

- If required files missing (templates, architecture docs), halt and notify user
- If external dependencies unavailable, document blocker in rollout plan and suggest alternatives

## Exit Criteria

- [ ] All tests passing
- [ ] Traceability validated
- [ ] UI changes follow `ui-consistency.md` (or the change has no UI)
- [ ] Rollout plan tasks complete and checked off
