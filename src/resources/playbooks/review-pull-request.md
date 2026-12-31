# Playbook: Review Pull Request

Reviews a PR for quality, functional correctness, and alignment with project goals. Posts review comments with actionable suggestions. Does NOT make code changes or commit anything.

## Inputs

- **pr-number** (optional) — GitHub PR number to review. If omitted, resolved via Phase 0.
- **ai-platform** (optional) — AI platform name for comment prefixes. Defaults to "AI".

## Process

### Phase 0: Resolve PR Number

If `pr-number` known, go to Phase 1

1. Check session context for PR references
   - If multiple → execute @node_modules/@xerilium/catalyst/playbooks/actions/auq.md to ask "Which PR to review?", list each (number, title)
2. If no context → query open PRs not authored by user:

   ```bash
   current_user=$(gh api user --jq .login)
   gh pr list --state open --limit 4 --json number,title,author,headRefName \
     | jq --arg u "$current_user" '[.[] | select(.author.login != $u)]'
   ```

   Execute @node_modules/@xerilium/catalyst/playbooks/actions/auq.md to ask "Which PR to review?", list each (number, title)
   If none, ask user for PR number

### Phase 1: Setup

1. **Verify PR:** `gh pr view {pr-number} --json number,title,body,state,baseRefName,headRefName,url,author`
2. **Check for uncommitted changes** before any branch operations — if present, stop and ask the user
3. **Check for a pending review:** `gh api graphql -f query='{repository(owner:"{owner}",name:"{repo}"){pullRequest(number:{pr-number}){reviews(states:[PENDING],first:1){nodes{id}}}}}'` — a node means the executing account has an unsubmitted review, and GitHub rejects a new one (422). Execute @node_modules/@xerilium/catalyst/playbooks/actions/auq.md to ask how to handle it, then act only on the answer:
   - **Add findings to it** (Recommended): keep `{review-id}` = the node `id`; Phase 6 adds findings to it
   - **Submit it as a comment-only review:** `gh api graphql -f query='mutation{submitPullRequestReview(input:{pullRequestReviewId:"{review-id}",event:COMMENT}){clientMutationId}}'`
   - **Discard it:** `gh api graphql -f query='mutation{deletePullRequestReview(input:{pullRequestReviewId:"{review-id}"}){clientMutationId}}'`
   - **Stop:** end the review; post nothing
4. **Assess local checkout:** For small PRs (<10 changed files), review diff inline. For larger PRs, check out locally: `gh pr checkout {pr-number}`
5. **Capture the head:** `gh pr view {pr-number} --json headRefOid -q .headRefOid` → `{head-sha}` (full 40-char SHA). Review that commit, and use it for the clean marker and as `commit_id` when posting
6. **Fetch diff:** `gh pr diff {pr-number}` and `gh pr diff {pr-number} --name-only`
7. **Read PR state:** execute @node_modules/@xerilium/catalyst/playbooks/actions/pr-state.md with `mode` = `read`
8. **Create tracking todo list**

### Phase 2: Context

1. **Read project conventions** — `CLAUDE.md` and referenced coding guidelines
2. **Read linked issue context** (if applicable) — extract issue numbers from PR title, fetch: `gh issue view {issue-number} --json title,body,labels`
3. **Read feature context** (if applicable) — check `.xe/features/` for related specs
4. **Read prior work artifacts** (if they exist) — research docs, plans, work logs
5. **Read full source files** for changed files to evaluate in context. If checked out locally, use Read tool; otherwise `gh api`.
   - **Skip for a light pass** (see Phase 3 Review depth): size the diff first, and read full files only for a full pass.
   - **Skip for trivial diffs:** If <20 changed lines and no structural changes (renames, new files, signature changes), diff context is sufficient.

### Phase 3: Analysis

**Review depth:** size the pass to the diff before reading further. A diff gets a light pass when it only changes docs prose, config values, renames, or generated files, and has 300 changed lines or fewer: read the diff and check it against the four dimensions, plus Spec form on any changed FR line and Related requirements on any changed feature. Any other diff, including any change to code, tests, or rules, gets the full pass below.

Evaluate the PR against four dimensions. Read relevant source files, tests, docs, and neighboring code as needed.

#### Quality

Code style and conventions, lint compliance, naming consistency, inline comments on non-obvious logic, test coverage (new tests, edge cases), security (no secrets, no injection vulnerabilities).

#### Functional correctness

Logic matches PR description, no off-by-one/null/edge-case bugs, breaking change risk, parameter validation, graceful error handling, completeness (implementation + tests + docs).

#### Project alignment

Architecture fit, focused scope (no over-engineering), changelog for external changes, documentation accuracy.

**PR title:** Strip the `type(scope):` prefix. The rest meets the bar when it is accurate, clear, customer-ready, and says what an end user can now do and where. A squash merge makes the title a permanent changelog line. Below the bar → add a file-level finding on the main (or first) changed file that proposes a new title. Keep the type and scope unless the diff contradicts them. Never edit the title of a PR you review.

#### Related requirements and sibling layers

For each changed feature, run `npx catalyst deps {feature-id} --reverse` and flag any FRs that set incompatible rules for one case. When the PR closes a gap at one layer (UI, query, API), check every sibling layer of the same rule for the same gap, and report any bypass path as ⚠️ Should fix.

#### Spec form

Applies to every FR line added or changed in a spec. Report each miss as ⚠️ Should fix.

- One requirement per FR; no "and" joining two behaviors
- Actor is the owner that implements the behavior, never "System"
- No inline FR IDs or code names; link with `@req` only
- No SHOULD or MAY without a stated condition; default behavior stated
- Child FR does not restate its parent
- Positive rule, not a negation
- No rationale, history, or deferred notes in the spec (use a help-wanted issue)
- FR is not placed between non-FR bullets

### Phase 4: Classify Findings

- **🚫 Blocker** — Must fix before merge. Bugs, security issues, breaking changes, data loss.
- **⚠️ Should fix** — Strong recommendation. Style violations, missing tests, incomplete docs, maintainability.
- **💡 Suggestion** — Nice to have. Alternative approaches, minor improvements, optimizations.

Before you classify a finding, check it against the real code. Drop each finding you cannot reproduce. Reproduce each blocker before it affects the verdict: run the failing case, or re-read the cited text if the PR changes only playbooks or specs. Drop each blocker that does not reproduce.

### Phase 5: User Consultation

Execute @node_modules/@xerilium/catalyst/playbooks/actions/auq.md to present review findings as separate questions per severity group (blockers, should-fix, suggestions) — skip empty groups.

**Group by theme first (file / subsystem / concern), then fit each theme to the comprehension budget.** The two axes compose — themes keep related findings in one coherent decision (see the 5+-item rule below); the budget decides how much each item needs and when a theme is too big for one option. Never let the budget dissolve a coherent theme into one-finding-per-question.

- **Obvious findings** (obvious bugs, typos, missing tests for trivial paths, lint violations) need no per-item explanation — collapse them into ONE terse group option naming the class (e.g. "4 lint/style fixes across api.ts and auth.ts"). Self-evident and low-risk.
- **Judgment findings** (design choices, scope, architecture, anything the author could reasonably contest) stay grouped by theme. Per item, name in order: (a) file:line anchor, (b) the **problem** in plain language, (c) the **ask** if it differs from the change (omit when identical), (d) the **recommended change** the option would post, (e) **rationale**. If a theme's findings can't all carry this under the 100-word cap, split THAT theme along a natural seam (sub-concern, file) via "Review by category" — keep the pieces coherent.

**NEVER cram every finding's full context into one option, and NEVER split a coherent theme into isolated single-finding questions just to be safe.** A wall of text and a flood of prompts both fail the reader. Split only when a theme genuinely exceeds the cap, along a seam that keeps each piece meaningful — never truncate per-item context to fit.

NEVER use cryptic shorthand (e.g., "S1: Refuse `-SkipBuild` for prod") — a reader opening the AUQ blind MUST be able to name the problem, the ask, the change, and why it is recommended from the option text alone.

- **🚫 Blockers** — Options: "Post all (Recommended)", "Review individually", "Skip all"
- **⚠️ Should fix** — Options: "Post all (Recommended)", "Review individually", "Skip all"
- **💡 Suggestions** — Options: "Post all (Recommended)", "Review individually", "Skip all"

When a group has 5+ items, group by theme (one theme = one file/subsystem/concern) and offer "Post all", "Review by category", "Skip all". Each theme's "Post all" option still follows the per-item structure above — themes constrain breadth, not depth.

If "Review individually"/"Review by category": execute @node_modules/@xerilium/catalyst/playbooks/actions/auq.md to present each finding individually with options "Post as-is (Recommended)", "Edit wording", "Downgrade severity", "Skip". Individual-finding questions MUST also state file:line, problem, proposed comment, and rationale in the question body.

### Phase 6: Post Review

1. **Determine line numbers from the diff.** The Reviews API `line`/`start_line` use new-file line numbers from `@@` hunk headers. Parse `gh pr diff {pr-number}`, count forward from hunk start. Use `side: "RIGHT"`. For multi-line: `start_line` = first, `line` = last.

2. **If the user chose to add findings to their pending review** (Phase 1), add each finding to `{review-id}` instead of step 3:

   ```bash
   gh api graphql -f query='mutation($id:ID!,$p:String!,$l:Int!,$b:String!){addPullRequestReviewThread(input:{pullRequestReviewId:$id,path:$p,line:$l,side:RIGHT,body:$b}){thread{id}}}' \
     -F id='{review-id}' -f p='{path}' -F l={line} -F b=@thread-body.md
   ```

   Write each body to `thread-body.md` first with a quoted heredoc (`cat > thread-body.md <<'EOF'`), so the shell never splits or expands it. Delete the file after posting.

   For multi-line, add `startLine`/`startSide: RIGHT`. Put the review summary (step 5 template) in the first thread's body; findings without a line become file-level threads (`subjectType: FILE`, no `line`). Leave the review pending (`updatePullRequestReview` cannot set a body on it) and tell the user to submit it. End here: skip Phase 7, since its threads stay hidden from the author until the review is submitted.

3. **Otherwise, submit a single review.** When the review has no findings, post one body-only `COMMENT` review whose body is the marker line (`type=Review`, no severity) then `⚛️ [Catalyst][{ai-platform}] Clean at {head-sha}` (the `{head-sha}` captured in Phase 1, also passed as `commit_id`, so a push during the review leaves the marker on the commit that was reviewed). A sweep skips a PR with this marker at its current head; a push re-queues it.

   ```bash
   gh api repos/{owner}/{repo}/pulls/{pr-number}/reviews \
     --input review.json
   ```

   ```json
   {
     "event": "COMMENT",
     "commit_id": "{head-sha}",
     "body": "{marker-review}\n⚛️ [Catalyst][{ai-platform}] **PR Review**\n\n...",
     "comments": [
       {
         "path": "src/example/file.ts",
         "line": 42,
         "side": "RIGHT",
         "body": "{marker-should-fix}\n⚛️ [Catalyst][{ai-platform}] ⚠️ **Should fix**\n\n..."
       }
     ]
   }
   ```

   Delete `review.json` after posting. Every comment body MUST start with the Catalyst comment marker on its own first line, then `⚛️ [Catalyst][{ai-platform}]` on the next. Build each marker with `npx catalyst pr marker --type review --platform {ai-platform}` (add `--severity Blocker|ShouldFix|Suggestion` for a line-level finding; omit it for the review body and clean review); never write one by hand. The same marker goes on the first line of each pending-review thread body.

   When the review finds this PR waits on another PR, run `npx catalyst pr block {pr-number} --blocked-by {owner/repo#N} --platform {ai-platform}` to set the native GitHub dependency (a blocker may be a PR or an issue), and say so in the review body. Never set it speculatively.

4. **Review event type:** Default `"COMMENT"`. MAY use `"REQUEST_CHANGES"` or `"APPROVE"` only with explicit user direction. Approvals MUST attribute to the user (e.g., "Approved by @username via Catalyst").

5. **Review body template:** a short summary only. Never repeat the inline comments in the body.

   ```markdown
   {marker-review}
   ⚛️ [Catalyst][{ai-platform}] **PR Review**

   {1-2 sentence assessment} · 🚫 {count} · ⚠️ {count} · 💡 {count}
   ```

   A finding with no line to anchor to goes in a file-level comment (`"subject_type": "file"`), never the body.

6. **Line-level comment template:**

   ````markdown
   {marker-severity}
   ⚛️ [Catalyst][{ai-platform}] {severity emoji} **{severity label}**

   {Description}

   **Suggestion:**

   ```suggestion
   {code — MUST span all relevant lines}
   ```
   ````

7. **Titles stay plain:** the prefix applies to comment and review bodies ONLY; NEVER add it to PR, issue or discussion titles or commit messages.
8. **Do NOT:** post without the marker line and `⚛️ [Catalyst][{ai-platform}]` prefix, make code changes/commits/pushes, post multiple separate reviews.

### Phase 7: Record State and Reconcile

1. Skip this step when Phase 6 ended with a pending review. Otherwise execute @node_modules/@xerilium/catalyst/playbooks/actions/pr-state.md with `mode` = `write` and this patch:
   - `phase`: `update` when the review has 🚫 or ⚠️ findings, else `ready`
   - `owner`: `author` when `phase` is `update`, else `maintainer`
   - `blockers`: one open item per 🚫 or ⚠️ finding (`id` = `{path}:{line}`, or `{path}` for a file-level finding; `text` = the one-line problem; `url` = the comment link). Mark `resolved` each earlier blocker in `state.blockers` that this review no longer finds
2. Run `npx catalyst pr {pr-number} --skip-merge` to update labels/assignees (plain `catalyst pr` merges Autopilot PRs; never run it here)

## CLI Reference

| Command                                                              | Purpose                          |
| -------------------------------------------------------------------- | -------------------------------- |
| `gh pr list --state open --limit 4 --json ...`                       | List recent open PRs (discovery) |
| `gh api user --jq .login`                                            | Get current user login           |
| `gh pr view {pr} --json ...`                                         | PR details                       |
| `gh pr checkout {pr}`                                                | Check out PR branch              |
| `gh pr diff {pr}`                                                    | View diff                        |
| `gh pr diff {pr} --name-only`                                        | List changed files               |
| `gh issue view {issue} --json ...`                                   | Linked issue details             |
| `npx catalyst pr state {pr} [--patch '{...}']`                       | Read or write the PR state       |
| `gh api repos/{owner}/{repo}/pulls/{pr}/reviews --input review.json` | Submit review                    |

## Error Handling

- **PR not found:** Verify PR number and `gh` CLI authentication
- **Permission denied:** Check repository access
- **API errors:** Retry with backoff for transient failures
- **Large PRs (>50 files):** Focus on most impactful files; note in review body that not all files were deeply reviewed

## Success Criteria

- [ ] PR metadata and diff fetched successfully
- [ ] Project conventions read and understood before analysis
- [ ] Full pass: all changed files read in full (not just diffs); light pass: the diff read and checked
- [ ] Changes evaluated against quality, functional correctness, and project alignment dimensions
- [ ] Findings classified by severity (blocker, should-fix, suggestion)
- [ ] User approved findings via AskUserQuestion before posting (unless there are no findings)
- [ ] Single cohesive review posted via GitHub Reviews API
- [ ] Every comment (body and line-level) starts with the `npx catalyst pr marker` line, then `⚛️ [Catalyst][{ai-platform}]`
- [ ] Line-level suggestion comments include `suggestion` code blocks spanning all relevant lines
- [ ] No code changes, commits, or pushes made
