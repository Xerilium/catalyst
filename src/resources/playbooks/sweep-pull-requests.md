# Playbook: Sweep Pull Requests

Works every open PR that involves the user, routed by the user's role in each, then reports only what needs the user. Authored PRs go through the update workflow; PRs awaiting the user's review go through the review workflow.

**CRITICAL**: Autonomous by default. Applies only non-controversial fixes, never approves, and keeps going until nothing dispatchable remains.

## Inputs

- **pr-numbers** (optional) — Limit the sweep to these PRs.
- **scope** (optional) — `update` or `review`, matching the update and review commands. Defaults to both.
- **execution-mode** (optional) — `autonomous` (default) or `interactive`. `interactive` keeps the delegated workflows' own consultation, like the review and update commands.
- **ai-platform** (optional) — AI platform name for comment prefixes. Defaults to "AI".

## Repositories

The search spans repositories, and `gh` and `catalyst pr` act on the current folder's repository. So:

- Work each PR from a checkout of the PR's repository: the current repository, else a clone you already have, else `gh repo clone {owner}/{repo} "$(mktemp -d)/{repo}"`
- Run `cd` into that checkout as its own command before any other command for the PR
- Run `catalyst pr` with `--repo {owner}/{repo}`, so it stops in a wrong folder
- Read that repository's labels and config, not the current one's
- In another repository, run `npx catalyst` the way its own package check says; a repo without Catalyst uses the skill's cached command
- Keep worktrees and scratch files outside the repository

## Labels

Use the repo's label names, never hardcoded ones. Per label: `labels.names.{id}` in `.xe/config/catalyst.json` if set; else the simple name when `labels.style` is `simple`; else the standard name (`key-value`, `custom`, and any other style use standard names).

| Id                 | Standard name          | Simple name        |
| ------------------ | ---------------------- | ------------------ |
| `release-blocker`  | `Release: Blocker ⛔`  | `release blocker`  |
| `release-priority` | `Release: Priority ⭐` | `release priority` |
| `release-stretch`  | `Release: Stretch 🍒`  | `release stretch`  |
| `paused`           | `Status: ⏸️ Paused`    | `paused`           |
| `wip`              | `Status: 🚧 WIP`       | `wip`              |

Never create labels. Add or remove only WIP; `npx catalyst pr` sets every other label. When one is missing from the repo, skip the step that uses it:

- **WIP missing:** warn once that parallel agents may overlap, and suggest `npx catalyst init` to sync labels

## Process

### Phase 1: Survey

One pass, no subagents, that changes nothing but what reconcile sets. The user is the current `gh` login (`@me`).

Given `pr-numbers`: skip the search and fetch those PRs. Otherwise list open PRs the user authored or was asked to review:

```bash
gh search prs --state open --author @me -- -label:"{paused}" --json repository,number,title,url,isDraft,labels,updatedAt
gh search prs --state open --review-requested @me --draft=false -- -label:"{paused}" --json repository,number,title,url,labels,updatedAt
```

Per candidate, first run `npx catalyst pr {pr-number} --repo {owner}/{repo}` to reconcile it, so labels are current. Then fetch once: `gh pr view {pr} --repo {owner}/{repo} --json reviews,title,url,author,isDraft,reviewDecision,mergeable,mergeStateStatus,statusCheckRollup,headRefOid,isCrossRepository,labels,updatedAt`. Fetch unresolved threads for authored PRs only.

Then drop what the query can't express:

- Draft PRs the user did not author, unless `pr-numbers` names them
- PRs the user already approved
- Skip the review pass for PRs with a user review whose body has `Clean at {head-sha}` matching `headRefOid`. A push re-queues the PR. The Title pass still runs: a title edit keeps `headRefOid`

Order the queue by release label: blocker, priority, none, stretch. Within each, reviews before updates, so others get unblocked before the user's own work. Then failing checks and conflicts, then unresolved threads, then longest waiting.

### Phase 2: Claim

Never update a PR another agent is updating.

- **Stale WIP:** remove the WIP label from any PR with no commit in 24 hours and no local or remote session on its worktree (`git worktree list`, open sessions).
- **Filter:** drop any PR with a WIP label this run did not apply. Re-read its labels before starting each PR's pass.
- **Start:** add the WIP label when you start sweeping a PR, and add the PR to this run's own list.
- **Finish:** remove the WIP label when the PR's pass ends, whether it succeeds or fails, before reconciling it. A leftover WIP label holds the Autopilot merge.

### Phase 3: Work each PR

Work every PR the same way, Autopilot or Blocked or not. Each PR takes exactly one pass, in its own subagent and its own fresh worktree off the PR head (`git fetch` + `git worktree add`), created outside the repository. NEVER recycle worktrees/folders! If the intended worktree path already exists, pick a new unused path (add a suffix like `-2`) instead of failing the pass or reusing the folder. Carry forward only the result summary, never the transcript. A PR gets one retry in total, whether the subagent failed or stalled.

**Silent subagents:** each subagent shows activity at least every 30 minutes (a push, comment, commit, or file written in its worktree). Check every 15 minutes with a background timer, never by blocking. With no activity for 45 minutes, stop it, release its worktree and WIP label (Phase 2 Finish), claim the PR again with the WIP label, then retry once in a fresh worktree from its breadcrumb. If the retry fails or stalls, report the PR as `Stalled`. Never try a third time.

**Breadcrumb:** the sweep (never the subagent) writes `.xe/runs/sweep-{owner}-{repo}-{pr-number}.json` per PR in the repo where the sweep started (or the run folder the package check named), not in the pass worktree. It holds the head SHA, the retry count, and the last step the sweep saw: claimed, pass started, pass returned, reconciled. Read it only when its head SHA matches the PR head; else overwrite it on a fresh pass. The retry count lasts the whole run: a PR that used its retry is reported, not retried, in the next iteration. Delete the file when a pass ends cleanly with no retry; else keep it for the run.

- **User authored it** → Execute @node_modules/@xerilium/catalyst/playbooks/update-pull-request.md (update pass)
- **User reviews it** → Execute @node_modules/@xerilium/catalyst/playbooks/review-pull-request.md (review pass)

In `autonomous` mode, bypass the delegated workflow's consultation and commit approvals.

#### Update pass

Only for PRs with unresolved threads, failing checks, or conflicts.

1. Classify each unresolved thread:
   - Last comment only confirms a fix → resolve
   - The user's own last comment defers to the reviewer, or the last comment carries 🧭 → leave
   - Claims a fix is absent but the pushed head has it → resolve with evidence
   - Root comment carries 🔒 → never resolve or fix; respond only if it asks something actionable, leave unresolved
   - Reviewer request stands unanswered, or class unclear → address (step 2)
2. Verify each reviewer claim against the real code. Valid: implement the best fix, not just the literal suggestion. Wrong: refute in the thread with evidence.
3. Run tests in the **foreground**. Push the fix before resolving its thread.
4. Rebase ONLY when required: the PR needs an already-merged commit to pass its gates (a bug fix, a feature it depends on), or the rebase is the last step before the PR can merge.
   - Never rebase just because the PR is behind or conflicting. It burns tokens.
   - Never skip a required rebase when that would leave the action on the author.
   - Rebase onto the base branch.
   - Rebase a stacked PR's base first. A stacked PR has a base branch that is another open PR's head. The rule applies only when a rebase is required.
   - On conflicts, regenerate generated files and use the merge-base to keep both sides' intent.
   - After a rebase, run the full typecheck and test suite before pushing. Scoped tests miss repo-wide checks.
   - Then push with `--force-with-lease`.
   - Never merge the base branch in. It shows every merged file as changed in the PR.
5. Failing checks: fix only code the PR touches, unless a human reviewer explicitly asks for a boy-scout fix.
6. Escalate instead of applying anything that changes scope or design, affects customers or system reliability, changes a user interface, user experience, or public API, or changes security or legal posture. Escalate once when a review keeps widening a partly done set of changes. Put it in the report only, never as a PR comment. A reply that hands a question back to the user on an authored PR carries 🧭.

Never discard or overwrite uncommitted work you did not create. If the PR's branch is checked out in another worktree with uncommitted changes, defer the PR.

Stash only in this pass's own worktree, on a PR whose WIP label this run added. Never stash in the main repo folder.

Never approve a PR, never add the Autopilot label yourself, and never merge the base branch in. Never merge a PR except through `npx catalyst pr {pr-number} --repo {owner}/{repo}` and its own gates.

Fork PRs from someone without write access to the repo: never execute their code without confirmation. If no one can answer (an unattended run), treat it as declined: review by reading only, never run the head another way, and report that checks were not run locally.

#### Review pass

Post one `COMMENT` review whose findings are line-level or file-level comments. The body is a short summary and never repeats those comments. Never post findings as PR comments. Never `APPROVE`.

#### Title pass

Part of every PR's one pass, authored or reviewed, even when nothing else needs work. A squash merge makes the PR title a permanent changelog line; nothing after the merge can fix it.

- **User authored it** → run the title step of the update pass (Phase 8 of the update playbook)
- **User reviews it** → run the title check of the review pass (Phase 3 of the review playbook)

#### Reconcile

After a PR's last change (push, reply, or review), and for every other PR in scope: remove this run's WIP label first, then run `npx catalyst pr {pr-number} --repo {owner}/{repo}` to reconcile labels/assignees before the report. It merges an Autopilot PR that meets every gate.

When it says `isn't merging` on an Autopilot PR you authored, fix the blocker the PR owns, push, and run it again: an unresolved thread, a failing or pending check, a failing Playwright test or console error, a `catalyst check` finding, or a merge state other than `CLEAN`. Per `mergeStateStatus`: `BEHIND` or `DIRTY` → rebase (resolve the conflict); `UNSTABLE` → fix the failing non-required check; `BLOCKED` → name the unmet rule after the other fixes; `UNKNOWN` → read again after a short wait, and report it if it persists; any other state, such as `DRAFT` → report it. Report any other hold, such as a missing code-owner approval, as the next action.

**Loop review:** when a PR you authored needs a pr-loop pass (`loopReview` is `true` and `loopPassUrl` is empty for its head, or Autopilot holds it with `PullRequestNotLooped`), with or without the Autopilot label, execute @node_modules/@xerilium/catalyst/playbooks/loop-pull-request.md on it. A clean loop posts the pr-loop pass comment that the gate needs.

**Local CI mode** (`pullRequests.merge.checks` is `local`, or `remote-local` (the default) while CI reports no check and expects no workflow): `local` ignores GitHub checks, so never wait for or fix them. Never hand the user a missing-comment failure you can clear yourself. On a PR you authored, run each step of the repo's CI workflows locally on the head commit. When every step passes, post a top-level comment whose body starts with `🤖 [AI] local CI passed` and names the full head SHA. Post it again after each push. When a step fails, fix it and run again; never post the pass comment for a failed run.

### Phase 4: Report and continue

At each iteration and CI wait, print a time-stamped progress table first: one row per state with PR numbers; omit empty rows. States: `Ready`, `Decide`, `Review`, `Author`, `Testing`, `Working` (pass running), `Pending` (queued), `Stalled` (reported as `Decide`; review the PR by hand).

Publish the report first, then keep going: re-survey (add this run's own list back in), and run Phases 2–3 again for any PR that needs a sweep, including ones that came in during the run. DO NOT STOP while PRs remain to sweep.

- **Checks running on a PR you pushed to:** set a background timer for the repo's usual check time (median duration of its last 10 successful runs from `gh run list`) and re-check when it fires; never block waiting. Still pending after two waits → report it as testing.
- **Stop when:** nothing dispatchable remains for the user, a decision blocks progress, a full pass makes no progress, or 10 iterations pass. Never end with a PR still assigned to the user for something you could do yourself.
- **Escalations:** once all other work is done, ask the user about every escalation in one AUQ pass (@node_modules/@xerilium/catalyst/playbooks/actions/auq.md), in every execution mode. Apply the answers. When no one can answer (an unattended run), leave them in the report only.
- **Permissions:** every command this sweep needs is in the skill's allowed tools. A denial is a sweep failure: finish everything else, then report the exact denied command and the allowed-tools entry that would permit it. Never work around it. Retry a failed bulk `gh` call once as individual per-PR calls.

#### Report format

Refresh any PR whose status is older than 10 minutes before every report. One row per PR, decisions first. Columns: PR, Title, Status, Next action. Link every PR as `[{number}]({url})`, with no `#`, and never mention a PR number without its link. In **Next action**, link each thread awaiting the user's answer.

```markdown
| PR                | Title   | Status   | Next action                      |
| ----------------- | ------- | -------- | -------------------------------- |
| [{number}]({url}) | {title} | {status} | {next action, with thread links} |

{n} PRs still to sweep · {n} in progress
**Gaps:** {each tool, permission, or environment gap once}
```

Statuses: `🧭 Decide` (your call), `👀 Review` (your approval), `⏳ Author` (waiting on the author), `⏳ Testing` (checks running), `✅ Ready` (ready to merge). Omit any line below the table that has nothing to show.

## Error Handling

- **PR not found / auth failure:** report once as a gap, continue with the rest
- **Rebase conflict:** resolve when both sides' intent is clear; if both sides changed the same logic, escalate
- **Test failure unfixable:** stop that PR as blocked, report the failing check
- **Subagent failure:** retry once (the PR's one retry in total), then report it as `Stalled`

## Success Criteria

- [ ] One survey, after reconciling each candidate, built the queue; no subagents spent surveying
- [ ] Each PR claimed with WIP, then took one pass by role, in its own fresh worktree and subagent, plus at most one retry
- [ ] Only non-controversial fixes applied; escalations in the report only
- [ ] Never approved a PR, added the Autopilot label, merged except through `catalyst pr`, merged the base branch in, or stashed outside this run's own worktree
- [ ] Every WIP label this run added was removed when its PR was done
- [ ] Every PR in scope was reconciled before it was worked and again before the report
- [ ] Escalations asked through AUQ when someone could answer
- [ ] Report published, then the sweep kept going until nothing dispatchable remained
