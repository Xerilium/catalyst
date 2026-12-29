---
triggers:
  - event: pull_request_review
    action: submitted
  - event: pull_request_review_comment
    action: created
  - event: pull_request_review_comment
    action: edited
  - event: issue_comment
    action: created
    args:
      issue_type: pull_request
  - event: issue_comment
    action: edited
    args:
      issue_type: pull_request
---

# Playbook: Update Pull Request

Analyzes PR feedback, implements agreed changes, and posts responses. Discussion and questions can be posted autonomously, but implementation changes require user approval.

**CRITICAL**: This playbook MUST run to completion. Success is 0 threads needing replies and 0 unaddressed check-run annotations. If work remains after a phase, state progress and ask if you should continue. Never stop without completing ALL work or explicitly asking to continue with a concise status showing threads/annotations remaining.

## Inputs

- **pr-number** (optional) — GitHub PR number to update. If omitted, resolved via Phase 0.
- **ai-platform** (optional) — AI platform name for comment prefixes. Defaults to "AI".

## Process

### Phase 0: Resolve PR Number

If `pr-number` known, go to Phase 1

1. Check session context for PR
   - If multiple → execute @node_modules/@xerilium/catalyst/playbooks/actions/auq.md to ask "Which PR to update?", list each (number, title)
2. If no context → query your 4 most recent open PRs:

   ```bash
   gh pr list --author @me --state open --limit 4 --json number,title,headRefName
   ```

   Execute @node_modules/@xerilium/catalyst/playbooks/actions/auq.md to ask "Which PR to update?", list each (number, title)
   If none, ask user for PR number

### Phase 1: Setup

1. **Verify PR:** `gh pr view {pr-number} --json number,title,body,state,baseRefName,headRefName,url`
2. **Check for uncommitted changes** before any branch operations — if present, stop, ask user how to handle, then ask them to re-run this command. DO NOT continue.
3. **Check out PR branch:** `gh pr checkout {pr-number}` — then verify with `git branch --show-current` that it matches the PR's `headRefName`. If not, stop and ask the user.
4. **Create tracking todo list**

### Phase 2: Research

1. **Fetch PR information:** `gh pr view {pr-number} --json number,title,body,author,reviews,comments`

2. **Fetch review threads.** Determine repo owner/name from local git context (`gh repo view --json owner,name`), then query:

   ```bash
   gh api graphql -F owner='{repo-owner}' -F repo='{repo-name}' -F pr={pr-number} -f query='
   query($owner: String!, $repo: String!, $pr: Int!) {
     repository(owner: $owner, name: $repo) {
       pullRequest(number: $pr) {
         reviews(states: [PENDING], first: 1) { totalCount }
         reviewThreads(first: 100) {
           nodes {
             isResolved
             comments(first: 50) {
               nodes {
                 databaseId
                 author { login }
                 body
                 path
                 line
                 createdAt
               }
             }
           }
         }
       }
     }
   }'
   ```

   From thread data, identify threads that need a response. Two kinds count: (1) the latest reply is from a user; (2) a Catalyst review finding (a `⚛️ [Catalyst]` comment with a 🚫/⚠️/💡 label) that no Catalyst response (`✅ Implemented`, `🤔 Needs discussion`, `❓ Question`, `✅ Force-accepted`) has answered. Track: thread preview, `#force-accept` tags, file/line context, comment `databaseId` values.

   **Fetch open comments.** Top-level comments and review bodies have no resolve state. One is open until it is hidden as Resolved:

   ```bash
   gh api graphql -F owner='{repo-owner}' -F repo='{repo-name}' -F pr={pr-number} -f query='
   query($owner: String!, $repo: String!, $pr: Int!) {
     repository(owner: $owner, name: $repo) {
       pullRequest(number: $pr) {
         comments(last: 100) { nodes { id url body createdAt isMinimized minimizedReason author { __typename login } } }
         reviews(last: 100) { nodes { id url body state isMinimized minimizedReason author { __typename login } } }
       }
     }
   }'
   ```

   A comment is **open** when all of these hold:

   - Not `isMinimized` with a `minimizedReason` of `resolved`
   - Not from a bot, and not a pending review
   - Has visible text once `<!-- -->` comments are removed
   - That text doesn't start with `🤖 [AI]` or `⚛️ [Catalyst]`, and isn't only `#autopilot`

   Track each open comment's `id`, `url`, and body, and carry it into Phase 3–5 as a feedback item. An earlier round may already have answered it; then it needs only Phase 7a.

3. **Fetch check-run annotations** for the PR's head commit — inline CI findings (e.g. lint/test errors) that GitHub attaches to specific diff lines and surfaces only in the Checks view, not in `gh pr view`/`gh pr diff` or the review-comment API:

   ```bash
   HEAD_SHA=$(gh pr view {pr-number} --json headRefOid -q .headRefOid)
   gh api repos/{owner}/{repo}/commits/$HEAD_SHA/check-runs --jq '.check_runs[] | {name, id, conclusion}'
   ```

   For each check run worth inspecting (`conclusion` of `failure` or `action_required`, or any lint/test run), fetch its annotations:

   ```bash
   gh api repos/{owner}/{repo}/check-runs/{check-run-id}/annotations
   ```

   Track each annotation's `path`, `start_line`/`end_line`, `annotation_level` (`notice`/`warning`/`failure`), `title`, and `message`. Annotations have no comment `databaseId` and no review thread to resolve — carry them into Phase 3–5 as feedback items alongside threads, but skip the Phase 5 reply-posting step for them since there is no thread. Confirm each fixed annotation in the Phase 7 summary comment instead.

4. **Check for a pending review** — `reviews.totalCount > 0` means the executing account has an unsubmitted review (GitHub shows pending reviews only to their author), which blocks threaded replies. Execute @node_modules/@xerilium/catalyst/playbooks/actions/auq.md to ask the user to choose: "I'll submit or discard it" (Recommended; re-check once they confirm), "Continue with unthreaded replies" (use the fallback in Error Handling), or "Cancel".

5. **Check for unaddressed feedback** — if there are no unresponded threads, unanswered open comments, or outstanding annotations, run Phase 7a, then the Phase 8 title check, summarize PR state, and stop.

6. **Read project context** — `CLAUDE.md` and referenced guidelines, `.xe/features/` specs and `.xe/rollouts/` rollout plans if applicable, linked issues if referenced.

### Phase 3: Classification

For each thread or annotation requiring a response, read relevant source files and classify:

- **✅ Routine** — High confidence, low risk (typos, whitespace, dead code, lint). Batch into single approval.
- **🔧 Targeted** — Clear fix with nuance (logic bugs, missing guards, logging). Group by type.
- **💬 Complex** — Judgment calls (push-backs, architecture, scope). Group by root issue.

### Phase 4: User Consultation

Execute @node_modules/@xerilium/catalyst/playbooks/actions/auq.md to present classified PR feedback for approval — use tier emoji and `[Q{n}/{total}]` prefix; pack up to 4 questions per call.

**Group semantically first (by type / root issue from Phase 3), then fit each group to the comprehension budget.** The two axes compose — semantic grouping keeps related feedback in one coherent decision; the budget decides how much each item needs and when a group is too big for one option. Never let the budget dissolve a coherent group into one-item-per-question.

- **Obvious items** (typos, whitespace, dead code, lint) need no per-item explanation — collapse them into ONE terse group option: reviewers + a plain description of the class (e.g. "3 mechanical fixes from @alice: typo, unused import, dead branch"). No problem/ask/rationale needed; they're self-evident and low-risk.
- **Items needing explanation** (targeted fixes, judgment calls) stay grouped by concern. Per item, name in order: (a) reviewer + file:line, (b) the **problem** in plain language, (c) the reviewer's **ask** if it differs from the change (omit when identical), (d) the **recommended change**, (e) **rationale**. If a group's items can't all carry this under the 100-word cap, split THAT group along a natural seam (sub-concern, file, reviewer) — keep the pieces semantically coherent; never scatter into one item per question.

**NEVER cram every item's full context into one option to keep a batch whole, and NEVER split a coherent group into isolated single-item questions just to be safe.** A wall of text and a flood of prompts both fail the reader. Split only when a group genuinely exceeds the cap, and split along a seam that keeps each piece meaningful.

**Push-back is a last resort — the goal is a green PR without sacrificing product vision or quality.** When the AI disagrees with the reviewer, before posting "Needs discussion," generate alternative approaches that could address the reviewer's underlying concern through other means — clarifying the spec, capturing a design decision, refactoring scope, partial acceptance, or surfacing a precondition the reviewer may have missed. Present those alternatives as options in the AUQ alongside "Push back firmly." Only escalate to true push-back when no alternative meaningfully resolves the concern. Push-back options MUST name what would be gained by pushing back AND what is being given up by not accepting the reviewer's ask.

NEVER use cryptic shorthand (e.g., "S1: Refuse `-SkipBuild` for prod") — a reader opening the AUQ blind MUST be able to identify the reviewer, name the problem, the ask, the change, and why it is recommended from the option text alone.

- **✅ Routine:** Collapse into one terse group option — obvious items need no per-item explanation. Options: "Approve all (Recommended)", "Break down by type", "Review individually".
- **🔧 Targeted:** One question per type-group (from Phase 3); split a group only if it exceeds the cap. Options: recommended fix "(Recommended)", alternative(s), "Need more context", "Defer to Q&A".
- **💬 Complex:** One question per root-issue group (from Phase 3); a group with genuinely independent judgment calls splits into one question each. Options follow the push-back-as-last-resort rule above: recommended approach "(Recommended)", 1–2 alternative-resolution paths (spec clarification, design-decision capture, partial accept, refactored scope, etc.), "Push back firmly" (last resort, with what's gained vs. given up), "Need more context", "Defer to Q&A".

**≤4 items:** Present all directly (skip summary). **>8 items:** Start with summary round per tier, then drill down as requested.

**Escalation:**

- "Need more context" → provide detail, re-present options. If explanation needs code blocks or structured content, write to console and ask user to type choice (AUQ hides console output).
- "Defer to Q&A" → pause AUQ, present inline, freeform conversation until resolved, then resume.

### Phase 5: Execute

1. **Post autonomous responses first** — questions and needs-discussion replies do not require user approval.
2. **Implement approved changes** following project conventions. Track explicitly changed files. Includes batch-approved routine fixes.
3. **Response templates** — every response MUST use `⚛️ [Catalyst][{ai-platform}]` prefix. The prefix applies to comment and review bodies ONLY; NEVER add it to PR, issue or discussion titles or commit messages. NOTE: GitHub attributes comments to the executing user's `gh` token; the `⚛️ [Catalyst]` body marker is the only signal that the comment came from Catalyst (commit-style `Co-authored-by` trailers do not apply to comments).
   - **✅ Implemented** — brief summary if deviating from request
   - **🤔 Needs discussion** (post autonomously) — concerns and alternative. Include: `Reply with #force-accept if you'd like me to implement this anyway.`
   - **✅ Force-accepted** — implemented as requested, note original concern
   - **❓ Question** (post autonomously) — clarifying question(s)
4. **Post replies** using `databaseId` from thread query. Use the _original_ comment ID, not a reply's ID. Every response MUST result in action — never acknowledge without acting.
   - Review comments: `gh api repos/{owner}/{repo}/pulls/{pr-number}/comments/<comment-id>/replies -f body="<response-body>"`
   - General PR comments: `gh pr comment {pr-number} --body "<comment-body>"`
   - Check-run annotations: no reply call (no thread exists) — fix the code; confirm the fix in the Phase 7 summary comment
   - Hold: when the author asks to hold the PR or thread for review, add 🧭 to the reply and leave the thread unresolved, so it waits on the author
   - If the user chose unthreaded replies, or a reply fails with `422` `user_id can only have one pending review per pull request`, use the pending-review fallback in Error Handling. Treat any other `422`/`404` as a normal API error.

### Phase 6: Validate

Only if implementation changes were made:

1. **Run relevant tests** from `CLAUDE.md`. Focus on changed files — full suite only if changes are broad.
2. Tests MUST have no errors. Tests SHOULD have no warnings.
3. If any spec changed, run `npx catalyst check` and fix every error before proceeding.
4. **Mutation-verify each fix that adds or changes a test:** copy the file aside, revert the fix by hand (no git command that touches the working tree), confirm the new test fails, then restore the copy. Skip fixes with no test.
5. If tests fail, fix before proceeding. If the fix changes approach, update the corresponding PR reply.

### Phase 7: Review and Commit

Only if implementation changes were made:

1. **Summarize all file changes** and ask user to review before committing. DO NOT stage, commit, or push until approved.
2. **After approval:** ‼️▶️ **MUST EXECUTE** @node_modules/@xerilium/catalyst/playbooks/actions/workflow-commit.md with:
   - `feature-id` = single feature ID when all changed files belong to one feature (or `init` / `blueprint` for those datasets); OMIT when PR feedback spans multiple features
   - `files` = the explicit list of files changed addressing this PR feedback
   - `description` = `Address PR #{pr-number} feedback` plus a short summary of what changed
   - `extra-trailers` = one `Co-authored-by: {reviewer} <{reviewer}@users.noreply.github.com>` line per reviewer whose feedback was addressed, plus `Co-authored-by: {ai-platform} <{ai-platform-email}>` for the executing AI platform

   One plain commit per round. Never amend. The only force-push is `--force-with-lease` after a rebase, under `sweep-pull-requests.md`.

3. **Push:** run `npx catalyst check`; push only if it reports 0 errors. Then `git push`
4. **Review PR title and body** — see Phase 8
5. **Post summary comment:**

   ```markdown
   ⚛️ [Catalyst][{ai-platform}] **PR Update Summary**

   **Addressed:** {count} thread(s), {count} check-run annotation(s)

   - ✅ Implemented: {count}
   - 🤔 Needs discussion: {count}
   - ❓ Questions: {count}

   **Annotations fixed:** {one line per annotation: `path:line` — {title} → {fix} (omit section if none)}

   {Brief summary of key changes}
   ```

### Phase 7a: Hide Addressed Comments

Run after the last push and reply, even when nothing changed. An open comment blocks the merge.

Hide a comment only when it is fully addressed: every ask is done, pushed, and answered.

**NEVER hide a comment that holds the PR or still waits on an answer**, such as:

- "Please wait", "don't merge yet", or any request to look again before the merge
- A comment with an ask you pushed back on or asked a question about
- A comment with an ask that is only partly done, or not yet pushed
- A comment you aren't sure about

Leave those visible; only the commenter or the PR author decides they are done.

```bash
gh api graphql -F id='{comment-node-id}' -f query='
mutation($id: ID!) {
  minimizeComment(input: {subjectId: $id, classifier: RESOLVED}) {
    minimizedComment { isMinimized minimizedReason }
  }
}'
```

List the comments left open, with their URLs, in the final report.

### Phase 7b: Finish the Rollout

PR came from `checkpoint-review` or `spec-review`, and its committed rollout in `.xe/rollouts/` is not complete? After every comment is addressed, run `/catalyst:rollout {rollout-id}` to finish it. Re-run the previous phase or make small updates first when the comments need it, then move to the next phase.

### Phase 8: PR Title and Body Review

1. **Check the PR title** on every update, even when nothing else changed. A squash merge makes the title a permanent changelog line.
   - Strip the `type(scope):` prefix. The rest meets the bar when it is accurate, clear, customer-ready, and says what an end user can now do and where.
   - Meets the bar → leave it unchanged
   - Below the bar → `gh pr edit {pr-number} --title "{new title}"`. Keep the type and scope unless the diff contradicts them.

Steps 2–5 run only if implementation changes were made:

2. **Fetch current PR body:** `gh pr view {pr-number} --json body --jq .body`
3. **Assess accuracy** — compare against branch state (changed files, commit message, scope of changes). Ask: does the body still correctly describe what this PR does?
4. **If accurate** → skip silently, no message to user
5. **If updates needed:**
   - Draft revised body: succinct and high-level; remove unnecessary detail; don't add details beyond what the change warrants
   - Update: `gh pr edit {pr-number} --body "{revised-body}"`
   - Report: "Updated PR body for accuracy"

### Phase 9: Reconcile

After the last push or reply: Run `npx catalyst pr {pr-number} --skip-merge` to sync labels/assignees (plain `catalyst pr` merges Autopilot PRs; never run it here)

## CLI Reference

| Command                                                        | Purpose                                                     |
| -------------------------------------------------------------- | ----------------------------------------------------------- |
| `gh pr list --author @me --state open --limit 4 --json ...`    | List your recent open PRs (discovery)                       |
| `gh pr view {pr} --json ...`                                   | PR details                                                  |
| `gh pr view {pr} --json body --jq .body`                       | Fetch PR body for accuracy review                           |
| `gh pr edit {pr} --body "{body}"`                              | Update PR body                                              |
| `gh pr checkout {pr}`                                          | Check out PR branch                                         |
| `gh api graphql -f query='...'`                                | Fetch review threads and pending-review count               |
| `gh api graphql -f query='mutation ... minimizeComment'`       | Hide an addressed comment as Resolved                       |
| `gh api repos/{owner}/{repo}/commits/{sha}/check-runs`         | List check runs for the PR's head commit                    |
| `gh api repos/{owner}/{repo}/check-runs/{id}/annotations`      | Fetch inline CI annotations for a check run                 |
| `gh api repos/{owner}/{repo}/pulls/{pr}/comments/{id}/replies` | Reply to review comment (use original `databaseId`)         |
| `gh pr comment {pr} --body "..."`                              | Post general PR comment                                     |
| `gh pr comment {pr} --body-file <file>`                        | Post consolidated comment when threaded replies are blocked |

## Error Handling

- **PR not found:** Verify PR number and `gh` CLI authentication
- **Permission denied:** Check push access to PR branch
- **API errors:** Retry with backoff for transient failures
- **Merge conflicts:** Stop and notify user; do not force push
- **Pending review blocks threaded replies:** replies return `422` `user_id can only have one pending review per pull request`; do not retry. Fallback: post one general comment via `gh pr comment {pr-number} --body-file <file>`, one heading per thread (`file:line` and comment `databaseId`). State that replies are not threaded because of an unsubmitted review. Comments in a pending review show in `reviewThreads` but return `404` from REST; handle them the same way.

## Success Criteria

- [ ] All threads have responses with `⚛️ [Catalyst]` prefix — in-thread, or in one consolidated comment when a pending review blocks replies; check-run annotations are fixed and confirmed in the summary comment
- [ ] User approved implementation plan before file changes
- [ ] Agreed changes are implemented
- [ ] Fully addressed open comments are hidden as Resolved; holds and pending questions stay visible
- [ ] Tests pass with no errors
- [ ] User approved changes before commit
- [ ] Only explicitly changed files staged and committed
- [ ] Changes pushed (only after user approval)
- [ ] Commit created via workflow-commit with reviewer + AI platform `Co-authored-by` trailers in `extra-trailers`
- [ ] PR body reviewed for accuracy; updated if needed (succinct, high-level)
- [ ] Summary comment posted to PR
- [ ] No instruction placeholders remain in responses
