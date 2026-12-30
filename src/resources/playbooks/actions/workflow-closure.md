# Close Out Workflow

Route external issues, identify follow-on work, clean up temporary files, and optionally commit or open a pull request.

‼️ Write for **Plain Language**: like a human explaining it to a teammate

## Inputs

- `rollout-id` (optional): In-progress rollout ID; rollout file at `.xe/rollouts/rollout-{rollout-id}.md`
- `workflow-id` (required when `rollout-id` is omitted): Kebab-case label for the workflow being closed (e.g. `init`); substitutes for `rollout-id` everywhere it appears
- `execution-mode`: `interactive`, `checkpoint-review`, `spec-review`, `final-review`, or `autonomous`
- `pr-type`: PR title type (`Feature`, `Bug`, `Blueprint`, etc.) — caller-supplied vocabulary

‼️ **Rollout-less callers** — single-pass playbooks that never create a rollout (e.g. `start-initialization.md`) — MUST omit `rollout-id` and pass `workflow-id`. Every rollout-derived step below carries an explicit **Rollout-less** fallback; follow it, never improvise one.

## Instructions

### 1. Identify follow-on work

Scan the rollout for:

- More runs queued
- Skipped changes that were out of scope
- Friction or rough edges noted during execution

**Rollout-less**: no rollout to scan and no runs can be queued — identify skipped out-of-scope changes and friction from this invocation's own execution instead.

### 2. Route closure decisions

_Skip steps 2-3 when `execution-mode` is `autonomous` — proceed directly to step 4._

⏸️ **STOP HERE** (non-`autonomous` only): Do NOT proceed unless the review action confirmed user "done"

Execute @node_modules/@xerilium/catalyst/playbooks/actions/auq.md to route external issues and confirm next steps:

- **Q1 — Save work**: indicate run/rollout name (rollout-less: `workflow-id`). Options: "Commit to current branch" / "Create pull request" / "Skip"
- **Q2 — External issues** (one Q per issue): summarize and ask how to address. Options: "Create GitHub issue" (plain title, no AI prefix) / "Add to feature feedback" / "Add to rollout" (omit when rollout-less) / "Skip"
- **Q3a — Follow-on work** (when identified): summarize items, then pick next action. Options: "Start next run" (omit when rollout-less) / "Address friction now" / "Defer to GitHub issue" / "Stop here"
  - **"Start next run"**: Read the rollout's next queued `## Run N` section. Name it, then tell the user to continue with `/catalyst:rollout {rollout-id}`. STOP — do NOT continue into Run N+1 in this invocation.
- **Q3b — No follow-on work**: confirm rollout closeout (by name). Options: "Delete rollout" / "Keep rollout for reference" / "Stop here"
  - **Rollout-less**: SKIP Q3b entirely — there is no rollout to retain or delete, so the question has no valid options

### 3. Clean up temporary files

Only delete files the user confirmed; never delete files outside the repository:

- Context files noted during scope phase
- The rollout plan (`.xe/rollouts/rollout-{rollout-id}.md`) — it may live on the PR branch, but it must be removed before the PR merges unless its `keep_until` frontmatter date covers the merge. If git tracks it, remove it with `git rm` and commit the removal (rollout-less: nothing to clean here)

### 4. Commit (if requested in Q1)

‼️▶️ **MUST EXECUTE** @node_modules/@xerilium/catalyst/playbooks/actions/workflow-commit.md with `feature-id` = primary feature ID (or `init` / `blueprint`; omit when unclear), `files` = every path touched during rollout, plus the rollout plan when it is retained for queued runs or git tracks it (to commit its edits or removal), `description` summarizing what changed and why.

### 5. Create pull request (if requested or `autonomous` mode)

_If PR not approved and execution mode is not `autonomous`, skip this step._

1. Verify current branch is not the default branch — if it is, create feature branch (`xe/{rollout-id}`; rollout-less: `xe/{workflow-id}`)
2. Remove foreign commits:
   1. Run `git fetch origin`.
   2. Set `{default-branch}` to the output of `gh repo view --json defaultBranchRef -q .defaultBranchRef.name`.
   3. Run `git log --oneline origin/{default-branch}..HEAD`.
   4. Find the rollout commits by SHA. Rollout commits are the commits this session made, plus the commits that were on `xe/{rollout-id}` when the rollout resumed, plus the commits that scope setup kept because an open PR has this branch as its head. Get the SHAs from the commit output and the branch history. Do not use the commit position, because foreign commits can be between rollout commits.
   5. If all listed commits are rollout commits, go to step 3.
   6. If you are not sure which commits are rollout commits, STOP and ask via AUQ.
   7. Write down the rollout commit SHAs. Reset the branch to `origin/{default-branch}`. Then cherry-pick only the rollout commits, in their initial order (`git cherry-pick <sha>...`).
   8. If a cherry-pick has a conflict, STOP and ask via AUQ.
   9. Run the tests again. Push with `git push --force-with-lease`.
   10. Never open a PR while foreign commits remain.
3. If rollout is complete, delete rollout plan at `.xe/rollouts/rollout-{rollout-id}.md` and commit the removal when git tracks it (leave if incomplete: a retained rollout must be removed before the PR is marked ready, unless `keep_until` covers the merge)
4. Create pull request into default branch, unless an open PR already has this branch as its head: then push to it, skip steps 5-8, and leave its title and body unchanged
5. Set title using Conventional Commits: `{type}({feature-id}): {change-description}` — prefer repo PR naming guidelines if defined. Keep the title plain: NEVER add `🤖 [AI]` or `⚛️ [Catalyst]` to it; the marker belongs only in the PR body
   - For init/blueprint PRs, set `feature-id` to `init` or `blueprint`
   - For multi-feature PRs, use primary feature ID; if none, remove `({feature-id})`
6. ALWAYS use the repo PR template when available; for the PR body, generate a Completed/Remaining/Findings summary from the rollout (under `autonomous`, review presents AFTER this step so its summary is not yet available; generate fresh from rollout state) Rollout-less: generate it from this invocation's completed work and the audit's findings.
7. Link related issues with `Fixes #{id}` or `Related to #{id}`
8. Assign reviewers per `.xe/product.md` team roles if defined

## Exit Criteria

- [ ] External issues routed to chosen tracking destinations
- [ ] Follow-on work routed (next run started, addressed now, deferred, or stopped)
- [ ] Temporary files cleaned up per user confirmation
- [ ] Work persisted as requested (commit, pull request, or none)
- [ ] PR branch holds only this rollout's commits on top of fresh `origin/{default-branch}`
- [ ] Rollout in terminal state (deleted on confirmed completion, retained when continued work queued); rollout-less: N/A, Q3b skipped
