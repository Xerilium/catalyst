---
id: pull-request-workflow
title: Pull Request Workflow
description: AI-assisted PR review, update, and autonomous loop workflows with severity-classified findings and threaded response posting.
dependencies:
  - ai-plugin
  - cli-pr
  - config-settings
  - context-storage
  - engineering-context
  - feature-context
  - playbook-actions-git
  - product-context
  - repo-labels
  - workflow-context
---

<!-- markdownlint-disable single-title -->

# Feature: Pull Request Workflow

## Purpose

AI-assisted workflows that review, update, and shepherd GitHub pull requests to completion. Excludes branch and release management.

## Scenarios

### FR:review: Review pull request

AI Agent needs to review a pull request for quality, correctness, and project alignment so that reviewers get structured, severity-classified feedback before merge.

- **FR:review.@ai-skill** (P2): Interface: `/catalyst:pr-review` → `review-pull-request.md`
  > - @req FR:ai-plugin/skills.@ai-skill
  - **FR:review.@ai-skill.platform** (P3): Command automatically sets `ai-platform` based on the invoking AI platform
    > - @req FR:ai-plugin/skills.transform.platform-claude
    > - @req FR:ai-plugin/skills.transform.platform-portable
- **FR:review.@playbook** (P2): Interface: `src/resources/playbooks/review-pull-request.md`
- **FR:review.input** (P2): Command accepts optional `pr-number`; if omitted, MUST resolve before proceeding
  - **FR:review.input.discovery** (P2): Infer PR from session context — AUQ if multiple PRs were referenced; otherwise query the 4 most recent open PRs not authored by the user and present for selection
- **FR:review.skip-merge** (P1): Playbook MUST run `npx catalyst pr {pr-number} --skip-merge` to sync labels, never plain `catalyst pr`
  > - @req FR:reconcile.skip-merge
- **FR:review.setup** (P2): AI Agent MUST verify the PR exists and is accessible, fetch PR metadata and diff
  - **FR:review.setup.get** (P2): Verify PR exists via `npx catalyst-github pr get`
  - **FR:review.setup.uncommitted** (P2): MUST stop and ask the user for guidance if local checkout has uncommitted changes
  - **FR:review.setup.pending-review** (P1): On a pending review, AI Agent MUST offer: submit as comment, discard, add findings, or stop
  - **FR:review.setup.checkout** (P3): SHOULD check out the PR branch locally only when the PR is large enough that reading full source files locally would be more token-efficient or improve review quality
  - **FR:review.setup.todo** (P3): MUST create a tracking todo list for review progress
- **FR:review.context** (P2): AI Agent MUST read project conventions (CLAUDE.md, coding guidelines, or equivalent) to understand the repo's standards before analysis
  > - @req FR:product-context/product.template
  > - @req FR:engineering-context/eng.template
  - **FR:review.context.issue** (P3): SHOULD read linked issue context if the PR title references an issue
  - **FR:review.context.feature** (P3): SHOULD read feature context (`.xe/features/` or equivalent) when available
    > - @req FR:feature-context/spec.template
  - **FR:review.context.prior** (P4): MAY read prior work artifacts (research, plans) if they exist
- **FR:review.analyze** (P1): AI Agent MUST evaluate the PR against four dimensions
  - **FR:review.analyze.quality** (P1): Quality — code style, lint compliance, naming, comments/docs, test coverage, security
  - **FR:review.analyze.correctness** (P1): Functional correctness — logic, breaking changes, data flow, error handling, completeness
  - **FR:review.analyze.alignment** (P1): Project alignment — product framework, architecture fit, scope focus, changelog, documentation
  - **FR:review.analyze.depth** (P2): AI skill MUST scale review depth to the diff, using diff size and the kind of change
    - **FR:review.analyze.depth.light** (P2): AI skill MUST give diffs that only change docs, config values, renames, or generated files a light pass
    - **FR:review.analyze.depth.full** (P2): AI skill MUST give every other diff, and every diff over 300 changed lines, the full review
  - **FR:review.analyze.related** (P2): AI skill MUST flag rules that conflict for one case, in the changed feature and in features that depend on it
  - **FR:review.analyze.siblings** (P2): AI skill MUST check every sibling layer of the same rule when a PR closes a gap at one layer
  - **FR:review.analyze.spec-form** (P1): Spec form — each added or changed FR has one requirement, an implementing actor, no inline FR references, stated conditions and defaults, and no rationale
- **FR:review.classify** (P1): AI Agent MUST classify each finding into severity tiers
  - **FR:review.classify.blocker** (P1): Blocker — must fix before merge (bugs, security issues, breaking changes, data loss risks)
    - **FR:review.classify.blocker.reproduce** (P2): AI skill MUST reproduce each blocker before it drives the verdict
  - **FR:review.classify.should-fix** (P2): Should fix — strong recommendation (style violations, missing tests, incomplete docs, maintainability concerns)
  - **FR:review.classify.suggestion** (P3): Suggestion — nice to have (alternative approaches, minor improvements, optional optimizations)
  - **FR:review.classify.verify** (P1): AI Agent MUST verify each finding against the real code and drop any it cannot reproduce
- **FR:review.mode** (P2): Command MUST accept an execution mode from the request or project config
  > - @req FR:workflow-context/execution-modes.default
  - **FR:review.mode.unset** (P2): [deferred] When no mode is set, AI Agent MUST consult the user on every finding before posting, as in interactive mode
  - **FR:review.mode.autonomous** (P2): [deferred] Under `autonomous`, AI Agent MUST post only clear-cut findings without consulting, and MUST hold judgment findings (design, scope, architecture, anything the author could reasonably contest) for one user consultation before the review is posted
  - **FR:review.mode.gated** (P2): [deferred] Under every other mode, AI Agent MUST consult the user on every finding before posting
- **FR:review.consult** (P1): AI Agent MUST present findings to the user via AskUserQuestion before posting them to GitHub
  - **FR:review.consult.progressive** (P1): Uses progressive approval pattern — one question per severity group (blockers, should-fix, suggestions) with bulk approve / review individually / skip options
  - **FR:review.consult.individual** (P2): For individual review, present each finding with post / edit wording / downgrade severity / skip options
  - **FR:review.consult.grouping** (P3): Groups with 5+ items MAY be grouped by theme with review-by-category option
- **FR:review.post** (P1): AI Agent MUST submit a single cohesive review to GitHub
  - **FR:review.post.event** (P1): MUST use COMMENT event type by default; MAY use REQUEST_CHANGES or APPROVE only with explicit user direction, and approval MUST be visibly attributed to the user, not the AI
  - **FR:review.post.body** (P2): AI Agent MUST keep the review body to a short summary (no recap) with severity counts
    - **FR:review.post.body.no-repeat** (P2): AI Agent MUST NOT repeat line-level comments in the review body
  - **FR:review.post.line-comments** (P2): Line-level comments for blockers, should-fix, and suggestions
  - **FR:review.post.suggestion** (P1): Line-level comments MUST include a GitHub-formatted `suggestion` code block when suggesting specific code changes
  - **FR:review.post.suggestion-span** (P2): Suggestion comments MUST span all relevant lines when a suggestion is provided
  - **FR:review.post.prefix** (P1): Every comment (body and line-level) MUST be prefixed with the AI identifier
  - **FR:review.post.marker** (P1): AI skill MUST start every comment, review body and thread it posts with the marker from `npx catalyst pr marker` and use no other source for it
    > - @req FR:cli-pr/marker.@cli
  - **FR:review.post.dependency** (P2): AI skill MUST set a native blocked-by dependency with `npx catalyst pr block`, and say so in the review body, when it finds the PR waits on another PR or issue, and MUST NOT set one speculatively
    > - @req FR:cli-pr/block.@cli
  - **FR:review.post.clean-marker** (P2): AI skill MUST post a body-only `COMMENT` review of prefix plus `Clean at {head-sha}` when it has no findings
  - **FR:review.post.clean-marker.head** (P2): AI skill MUST pin the clean marker to the head SHA captured at the start of the review
  - **FR:review.post.no-changes** (P1): MUST NOT make code changes, commits, or pushes
  - **FR:review.post.pending** (P1): AI Agent MUST add findings to the pending review when the user chooses that option
    - **FR:review.post.pending.no-reconcile** (P1): AI Agent MUST skip reconciliation while the review stays pending
- **FR:review.lifecycle** (P1): AI Agent MUST reconcile the PR's labels and assignees after posting the review
  > - @req FR:reconcile

### FR:comment: Mark Catalyst comments

Tool author needs every comment Catalyst posts to carry a machine-readable marker, so tools can tell an agent comment from a human one even when both come from the same account.

- **FR:comment.format** (P1): Marker builder MUST write the marker as one HTML comment, `<!-- catalyst:comment v={v} type={type} [severity={severity}] platform={platform} -->`, with its fields as space-separated `name=value` pairs in a fixed order
  > - @req FR:$comment-marker
  - Example: `<!-- catalyst:comment v=1 type=Review severity=Blocker platform=Claude -->`
- **FR:comment.version** (P1): Marker builder MUST write `v=1` and MUST bump `v` on an incompatible change
- **FR:comment.type** (P1): Marker builder MUST accept only a listed `type`
  > - @req FR:$comment-marker
- **FR:comment.severity** (P1): Marker builder MUST accept `severity` only with type `Review`, and only a listed value
  > - @req FR:$comment-marker
- **FR:comment.platform** (P2): Marker builder MUST write `platform` as the PascalCase `ai-platform` that posts the comment, or `AI` when it is unknown
- **FR:comment.naming** (P2): Marker builder MUST write each key as one lowercase word (camelCase for a future multi-word key) and each value in PascalCase with acronyms uppercase
- **FR:comment.single-source** (P1): Marker builder MUST be the only function that builds a marker
- **FR:comment.parse** (P1): Marker reader MUST read a marker only from the first line of a comment body
  - **FR:comment.parse.unknown** (P1): Marker reader MUST ignore fields it does not know
  - **FR:comment.parse.case** (P1): Marker reader MUST match values case-insensitively and accept `should-fix` for `ShouldFix`
  - **FR:comment.parse.fields** (P1): Marker reader MUST read the earlier field names `kind` and `by`
- **FR:comment.legacy** (P1): PR rules that match the visible prefix MUST treat a marked comment as an agent comment
  - **FR:comment.legacy.unmarked** (P1): PR rules that match the visible prefix MUST keep matching comments that have no marker
  - **FR:comment.legacy.hash-commands** (P1): Hash-command reader MUST ignore a hash command in a marked comment
  - **FR:comment.legacy.pass-comments** (P1): Local CI and pr-loop pass checks MUST find their prefix after the marker line
- **FR:comment.prefix** (P1): PR rules that match the visible prefix MUST accept `⚛️ [Catalyst]`, `⚛️ [Catalyst][{platform}]`, `⚛️ [Reactor]`, and the earlier `🤖 [AI]` as the agent prefix
- **FR:comment.pass-prefix** (P1): Local CI and pr-loop pass checks MUST accept `⚛️ [Catalyst] local CI passed` and `⚛️ [Catalyst] pr-loop passed`, and the earlier `🤖 [AI]` forms

### FR:state: Keep one state comment per pull request

Developer needs one shared record of a pull request's working state on the PR, so that the next session, person, or program can continue the work without a checkout.

- **FR:state.marker** (P1): State builder MUST start the comment with `<!-- catalyst:pr-state v={version} -->`, where `{version}` is `1` until an incompatible change bumps it
- **FR:state.schema** (P1): State (@req FR:playbook-actions-git/$pr-state)
- **FR:state.view** (P2): State builder MUST put a human-readable view of each section below the marker
  - **FR:state.view.prefix** (P2): State builder MUST start the view with `⚛️ [Catalyst] PR state`
  - **FR:state.view.order** (P3): State builder MUST show the sections in this order: decisions, open threads, blockers, last report, follow-ups, last sweep, session
- **FR:state.data** (P1): State builder MUST store the state as JSON in a hidden `<!-- catalyst:pr-state:data` block at the end of the body, with the JSON on its own line and `-->` after it
  - **FR:state.data.truth** (P1): State reader MUST take the state from the data block only, never from the view
  - **FR:state.data.escape** (P1): State builder MUST escape `<` and `>` in the JSON as `\u003c` and `\u003e`
- **FR:state.version** (P1): State reader MUST reject a marker version newer than the versions it supports
- **FR:state.unknown** (P2): State builder MUST keep each unknown top-level field and section unchanged
  - **FR:state.unknown.read** (P2): State reader MUST ignore unknown fields and sections
- **FR:state.agent** (P1): Hash-command reader MUST ignore a hash command in a state comment
- **FR:state.plain** (P2): In a repository without Catalyst, the state comment MUST be the only record of the working state of a PR
- **FR:state.rollout** (P2): In a Catalyst repository, the state comment MUST link to the rollout file in the `rollout` field
  - Rationale: One owner per fact. The rollout holds the run state while work is active; the comment holds what other people and tools need to see after.
  > - @req FR:playbook-actions-git/$pr-state
  - **FR:state.rollout.nocopy** (P2): The state comment MUST NOT copy the rollout content
- **FR:state.phase** (P1): Command MUST set `phase` to the step the PR is in
- **FR:state.owner** (P1): Command MUST set `owner` to who acts next
- **FR:state.blockers** (P1): Command MUST list each open blocker in `blockers`
- **FR:state.sweep** (P2): Command MUST set `lastSweep` after each sweep pass over the PR
- **FR:state.header** (P3): State builder MUST show `phase` and `owner` in the first line of the view
- **FR:state.read** (P1): Command MUST read the PR's state with `npx catalyst pr state {pr-number}` before it works on the PR
  > - @req FR:cli-pr/state.read
- **FR:state.write** (P1): Command MUST write the PR's state with `npx catalyst pr state {pr-number} --patch`
  > - @req FR:cli-pr/state.write
  - **FR:state.write.review** (P1): Review command MUST write `phase`, `owner`, and its open findings as `blockers` after it posts its review
  - **FR:state.write.update** (P1): Update command MUST write `phase`, `owner`, `decisions`, and the status of each `threads` item after its last push or reply
  - **FR:state.write.loop** (P2): Loop command MUST write `phase`, `owner`, and `blockers` when it stops, with the stop reason in `report`
  - **FR:state.write.sweep** (P1): Sweep command MUST write `lastSweep` after each PR's pass
  - **FR:state.write.session** (P2): Command MUST set `session` on every write
- **FR:state.degrade** (P1): Command MUST continue its pass when a state read or write fails, and report the failure
  - Rationale: State is a record, not a gate.

### FR:update: Update pull request

AI Agent needs to analyze PR feedback and implement approved changes so that all review threads get responses and valid suggestions are implemented with reviewer attribution.

- **FR:update.@ai-skill** (P2): Interface: `/catalyst:pr-update` → `update-pull-request.md`
  > - @req FR:ai-plugin/skills.@ai-skill
  - **FR:update.@ai-skill.platform** (P3): Command automatically sets `ai-platform` based on the invoking AI platform
    > - @req FR:ai-plugin/skills.transform.platform-claude
    > - @req FR:ai-plugin/skills.transform.platform-portable
- **FR:update.@playbook** (P2): Interface: `src/resources/playbooks/update-pull-request.md`
- **FR:update.input** (P2): Command accepts optional `pr-number`; if omitted, MUST resolve before proceeding
  - **FR:update.input.discovery** (P2): Infer PR from session context — AUQ if multiple PRs were referenced; otherwise query the 4 most recent open PRs authored by the user and present for selection
- **FR:update.setup** (P2): AI Agent MUST verify the PR exists, check out the PR branch, verify the branch switched correctly, and stop with guidance if uncommitted changes exist
  - **FR:update.setup.get** (P2): Verify PR exists via `npx catalyst-github pr get`
  - **FR:update.setup.uncommitted** (P2): MUST stop and ask the user for guidance if uncommitted changes exist
  - **FR:update.setup.checkout** (P1): Check out the PR branch via `gh pr checkout`
  - **FR:update.setup.branch** (P1): MUST verify the checked-out branch matches the PR's head ref; committing on the wrong branch can cause serious problems
  - **FR:update.setup.todo** (P3): MUST create a tracking todo list for all feedback items
- **FR:update.skip-merge** (P1): Playbook MUST run `npx catalyst pr {pr-number} --skip-merge` to sync labels, never plain `catalyst pr`
  > - @req FR:reconcile.skip-merge
- **FR:update.research** (P1): AI Agent MUST fetch all PR threads and identify threads not yet replied to by the AI
  - **FR:update.research.threads** (P1): Fetch threads via `npx catalyst-github pr threads`
  - **FR:update.research.findings** (P1): MUST treat an unanswered Catalyst review finding (a prefixed comment with a severity label and no later Catalyst response) as needing a response, so pr-review findings reach pr-update
  - **FR:update.research.metadata** (P2): SHOULD track thread metadata including file/line, discussion topic, previous AI responses, and force-accept tags
  - **FR:update.research.context** (P2): MUST read project conventions (CLAUDE.md, coding guidelines, or equivalent) before analyzing feedback
    > - @req FR:product-context/product.template
    > - @req FR:engineering-context/eng.template
  - **FR:update.research.annotations** (P2): MUST fetch check-run annotations for the PR's head commit and track them as feedback items alongside threads — these are inline CI findings (e.g. lint/test errors) that GitHub displays on specific diff lines but that do not appear via thread or comment queries
  - **FR:update.research.pending-review** (P2): AI Agent MUST detect an unsubmitted review owned by the executing account and ask the user to submit or discard it, continue with unthreaded responses, or cancel
  - **FR:update.research.exit** (P3): If no threads need responses and no annotations are outstanding, MUST report and exit without changes
- **FR:update.classify** (P1): AI Agent MUST classify each thread into feedback tiers
  - **FR:update.classify.routine** (P2): Routine — high confidence, low risk, straightforward fixes (typos, whitespace, dead code, lint)
  - **FR:update.classify.targeted** (P2): Targeted — clear fix with nuance (logic bugs, missing guards, logging improvements)
  - **FR:update.classify.complex** (P2): Complex — judgment calls (push-backs, architecture decisions, scope questions, disagreements)
- **FR:update.mode** (P2): Command MUST accept an execution mode from the request or project config
  > - @req FR:workflow-context/execution-modes.default
  - **FR:update.mode.unset** (P2): [deferred] When no mode is set, AI Agent MUST consult the user before implementing changes and before committing, as in interactive mode
  - **FR:update.mode.autonomous** (P2): [deferred] Under `autonomous`, AI Agent MUST apply only non-controversial or quality-improving changes without consulting, commit and push without the approval gate, and hold controversial or unclear items for one user consultation at the end
    > - @req FR:loop.round.autonomy
    > - @req FR:loop.round.flag
  - **FR:update.mode.final-review** (P2): [deferred] Under `final-review`, AI Agent MUST apply the same non-controversial changes without consulting, then present the changes and held items for review before posting replies, committing, or pushing
  - **FR:update.mode.gated** (P2): [deferred] Under `interactive`, `checkpoint-review`, and `spec-review`, AI Agent MUST consult the user before implementing changes and before committing
- **FR:update.consult** (P1): AI Agent MUST present items via AskUserQuestion before implementing them
  - **FR:update.consult.routine** (P2): Routine items batched into one question with bulk approve option
  - **FR:update.consult.individual** (P2): Targeted and complex items get individual questions with a recommended action
  - **FR:update.consult.escalation** (P3): Escalation paths: "Need more context" provides additional detail then re-presents decision; "Defer to Q&A" pauses AUQ for freeform conversation
  - **FR:update.consult.small** (P3): When 4 or fewer total items, present all directly in a single AUQ call
  - **FR:update.consult.large** (P3): When 8+ items, start with a summary round per tier before drilling down
- **FR:update.execute** (P1): AI Agent MUST implement approved changes and post threaded responses
  - **FR:update.execute.implement** (P1): Implement approved changes following project conventions
  - **FR:update.execute.pushback** (P1): If AI disagrees with feedback, push back firmly once with reasoning and include force-accept instructions for override
  - **FR:update.execute.force-accept** (P1): Force-accept tag overrides AI judgment; implement with a note recording the original concern
  - **FR:update.execute.autonomous** (P2): Discussion and question responses MAY be posted autonomously without user approval
  - **FR:update.execute.action** (P1): Every response MUST result in action — implement, push back, or ask for clarification; never acknowledge without acting
  - **FR:update.execute.reply** (P1): Post threaded replies via `npx catalyst-github pr reply`
    - **FR:update.execute.reply.marker** (P1): AI Agent MUST start every reply and summary comment it posts with a marker from `npx catalyst pr marker` or `npx catalyst pr comment`, never one written by hand
      > - @req FR:cli-pr/marker.@cli
      > - @req FR:cli-pr/comment.@cli
    - **FR:update.execute.reply.dependency** (P2): AI Agent MUST set a native blocked-by dependency with `npx catalyst pr block`, and say so in the summary, when it finds the PR waits on another PR or issue, and MUST NOT set one speculatively
      > - @req FR:cli-pr/block.@cli
    - **FR:update.execute.reply.annotations** (P2): MUST address check-run annotations by fixing the code (or implementing the agreed change) and MUST NOT attempt a threaded reply — annotations have no comment thread or `databaseId`; MUST confirm each fixed annotation in the PR summary comment
    - **FR:update.execute.reply.fallback** (P2): AI Agent MUST post all responses in one general comment when the user chooses to continue past a pending review, or a reply fails because of one
      - **FR:update.execute.reply.fallback.attribution** (P3): AI Agent MUST identify the thread each response answers
      - **FR:update.execute.reply.fallback.disclosure** (P3): AI Agent MUST state in the comment that responses are unthreaded because of an unsubmitted review
  - **FR:update.execute.hold** (P1): AI Agent MUST add 🧭 to its reply when the author asks to hold the PR or thread for review
    > - @req FR:playbook-actions-git/github-pr-get.awaiting-author.marker
    - **FR:update.execute.hold.open** (P1): AI Agent MUST leave a held thread unresolved
  - **FR:update.execute.templates** (P2): Responses use standard templates: Implemented (`✅`), Needs discussion (`🤔`), Force-accepted (`✅`), Question (`❓`)
- **FR:update.validate** (P1): AI Agent MUST validate changes after implementation
  - **FR:update.validate.tests** (P1): MUST run relevant tests after implementing changes
  - **FR:update.validate.errors** (P1): MUST have no errors (boy scout rule)
  - **FR:update.validate.warnings** (P2): SHOULD have no warnings
  - **FR:update.validate.mutation** (P2): AI skill MUST confirm that each test a fix adds or changes fails without that fix
  - **FR:update.validate.fix** (P2): If tests fail, fix before proceeding and update corresponding PR reply if fix changes approach
  - **FR:update.validate.check** (P1): MUST run `catalyst check` and fix its errors before pushing a change that touches a spec
- **FR:update.commit** (P1): AI Agent MUST get user approval before committing and pushing, then push using workflow-commit
  > - @req FR:workflow-context/commit.action
  - **FR:update.commit.review** (P1): Summarize all file changes and ask user to review before committing
  - **FR:update.commit.one** (P2): AI skill MUST land all of an update round's changes as one plain commit on top of the branch
  - **FR:update.commit.no-amend** (P2): AI skill MUST NOT amend a commit already on the branch
  - **FR:update.commit.attribution** (P1): Commits MUST include Co-Authored-By trailers for every reviewer whose feedback was addressed, plus Co-Authored-By Catalyst and the AI platform, passed via the workflow-commit action's `extra-trailers` input
    > - @req FR:workflow-context/commit.trailer
  - **FR:update.commit.summary** (P2): MUST post a summary comment on the PR listing addressed threads with counts by response type (implemented, needs discussion, question)
- **FR:update.body-review** (P2): After pushing, AI Agent MUST review the PR body for accuracy and update it if needed
  - **FR:update.body-review.accuracy** (P2): Review the current PR body against the actual state of the branch and address any inaccuracies
  - **FR:update.body-review.succinct** (P2): Prefer succinct, high-level PR bodies — remove detail that isn't needed; avoid adding context beyond what is necessary to understand the change
  - **FR:update.body-review.no-update** (P3): If the PR body is already accurate, MUST skip the update without prompting the user
- **FR:update.rollout** (P1): Playbook MUST run `/catalyst:rollout {rollout-id}` once every comment is addressed
  - Applies to a `checkpoint-review` or `spec-review` pull request with an incomplete committed rollout
  - **FR:update.rollout.rerun** (P2): Playbook MAY re-run the previous phase or make small updates before it moves to the next phase
- **FR:update.lifecycle** (P1): AI Agent MUST reconcile the PR's labels and assignees after its last push or reply
  > - @req FR:reconcile

### FR:loop: Run autonomous review-update loop

AI Agent needs to iterate review and update cycles without supervision so that a pull request converges to zero significant findings and the user gets one consolidated recap instead of per-round prompts.

- **FR:loop.@ai-skill** (P2): Interface: `/catalyst:pr-loop` → `loop-pull-request.md`
  > - @req FR:ai-plugin/skills.@ai-skill
  - **FR:loop.@ai-skill.platform** (P3): Command automatically sets `ai-platform` based on the invoking AI platform
    > - @req FR:ai-plugin/skills.transform.platform-claude
    > - @req FR:ai-plugin/skills.transform.platform-portable
- **FR:loop.@playbook** (P2): Interface: `src/resources/playbooks/loop-pull-request.md`
- **FR:loop.input** (P2):
  - `pr-number` (int?) – if missing, use the same discovery as the update workflow (most recent open PRs authored by the user)
  - `max-rounds` (int?) – Bounds total iterations; Default: 3
- **FR:loop.setup** (P2): Command MUST verify the PR exists, check out the PR branch, and stop if uncommitted changes exist
  - **FR:loop.setup.uncommitted** (P1): Command MUST stop before the first round if uncommitted changes exist; the loop MUST NOT discard user work
  - **FR:loop.setup.pending-review** (P2): Command MUST check for an unsubmitted review owned by the executing account before the first round and ask the user how to proceed, per FR:update.research.pending-review
    - **FR:loop.setup.pending-review.clear** (P1): Command MUST offer only submit, discard, or stop for a pending review
- **FR:loop.skip-merge** (P1): Playbook MUST run `npx catalyst pr {pr-number} --skip-merge` to sync labels, never plain `catalyst pr`
  > - @req FR:reconcile.skip-merge
- **FR:loop.mode** (P2): [deferred] Command MUST always run autonomously; when the project config sets a different mode for `pr-loop`, command MUST say the setting is ignored and continue
  > - @req FR:workflow-context/execution-modes.default
- **FR:loop.round** (P1): Command MUST execute each round as a review step followed by an update step
  - **FR:loop.round.review** (P1): Command MUST run the review step in a subagent so each round evaluates the PR without inheriting the update step's reasoning
    - **FR:loop.round.review.materiality** (P2): Review step MUST mark each should-fix finding as material or polish so the loop can detect diminishing returns
  - **FR:loop.round.update** (P1): Command MUST run the update step in the primary agent so round history accumulates for the final summary
  - **FR:loop.round.autonomy** (P1): Command MUST autonomously apply only non-controversial fixes and changes that improve quality or usability
  - **FR:loop.round.flag** (P1): Command MUST leave a comment describing the risk and flag for user review when a recommendation is controversial or its correctness is unclear, rather than applying it
  - **FR:loop.round.record** (P2): Command MUST record per-round findings by severity, changes applied, and flagged items
- **FR:loop.exit** (P1): Command MUST stop iterating when any exit condition is met
  - **FR:loop.exit.resolved** (P1): Command MUST stop when a review round finds no blockers and no material should-fix findings
  - **FR:loop.exit.diminishing** (P1): Command MUST stop when a round's findings are only polish, or when two consecutive rounds surface only newly-invented should-fix without resolving pre-existing ones, to avoid chasing low-value nits
  - **FR:loop.exit.round-limit** (P1): Command MUST stop when the round limit is reached, reporting unresolved findings
  - **FR:loop.exit.no-progress** (P1): Command MUST stop when a round resolves no findings and applies no changes, to prevent a loop that never converges
  - **FR:loop.exit.blocked** (P1): Command MUST stop and surface to the user when a step fails or a merge conflict occurs
- **FR:loop.consult** (P1): Command MUST consult the user via AUQ on all flagged items once, at the end of the loop after every other finding is resolved
- **FR:loop.pass** (P2): Command MUST post a pr-loop pass comment naming the full head SHA when the loop ends clean
  > - @req FR:playbook-actions-git/github-pr-get.loop-review
  > - @req FR:playbook-actions-git/github-pr-get.loop-review.pass
  - **FR:loop.pass.clean** (P2): Command MUST treat the loop as clean only when every finding is resolved, or the loop stopped on diminishing returns, with nothing flagged
  - **FR:loop.pass.scope** (P2): Command MUST post the pass comment only when a clean pr-loop is required
  - **FR:loop.pass.order** (P2): Command MUST post the pass comment before it reconciles the PR
  - **FR:loop.pass.post** (P2): Command MUST post the pass comment with `npx catalyst pr comment --type loop`, so it starts with the marker
    > - @req FR:cli-pr/comment.@cli
- **FR:loop.lifecycle** (P1): Command MUST reconcile the PR's labels and assignees before the summary
  > - @req FR:reconcile
- **FR:loop.autopilot** (P2): When `autonomy` is `true` and the loop did not stop blocked, Command MUST add the Autopilot label
  > - @req FR:config-settings/$config
  > - @req FR:config-settings/config.@api
  > - @req FR:sweep.input
- **FR:loop.label** (P1): Command MUST remove the Needs PR Loop label unless the loop ended blocked
  > - @req FR:repo-labels/catalog.needs-pr-loop
  - **FR:loop.label.reconcile** (P1): Command MUST run `catalyst pr --skip-merge` after it removes the label
- **FR:loop.output** (P1): Terminal summary — TLDR, not verbose:
  - Per-round findings by severity with resolution
  - Aggregate totals: feedback applied, bugs fixed, improvements made
  - Flagged and unresolved items with the stop reason

### FR:sweep: Sweep pull requests

AI Agent needs to work every open PR that involves the user, routed by the user's role in each, so that nothing assigned to the user stays idle and the user sees only the decisions that need them.

- **FR:sweep.@ai-skill** (P2): Interface: `/catalyst:pr-sweep` → `sweep-pull-requests.md`
  > - @req FR:ai-plugin/skills.@ai-skill
- **FR:sweep.@playbook** (P2): Interface: `src/resources/playbooks/sweep-pull-requests.md`
- **FR:sweep.input** (P2):
  - `pr-numbers` (int[]?) – limit the sweep to these PRs
  - `scope` (`update`|`review`?) – run one role only, matching `/catalyst:pr-update` and `/catalyst:pr-review`; Default: both
  - `execution-mode` (`autonomous`|`interactive`?) – `interactive` keeps the update and review workflows' own consultation, like `/catalyst:pr-update` and `/catalyst:pr-review`; Default: `autonomous`
  - `ai-platform` (string?) – AI platform name for comment prefixes; Default: `AI`
- **FR:sweep.platform** (P3): Command MUST set `ai-platform` to the invoking AI platform
- **FR:sweep.actor** (P2): Command MUST resolve the user from the current `gh` login, never a hardcoded name
- **FR:sweep.labels** (P1): Command MUST use the repository's label names from the label config, never hardcoded names
  > - @req FR:repo-labels/sync.config
  > - @req FR:repo-labels/catalog
  - **FR:sweep.labels.no-create** (P1): Command MUST NOT create labels
  - **FR:sweep.labels.owner** (P1): Command MUST NOT add or remove any label but WIP
  - **FR:sweep.labels.missing** (P1): Command MUST skip any step whose label is missing from the repository
    - **FR:sweep.labels.missing.wip** (P1): Command MUST warn that parallel agents may overlap when the WIP label is missing, and suggest running `npx catalyst init` to sync labels
      > - @req FR:repo-labels/catalog.wip
- **FR:sweep.survey** (P1): Command MUST build the work queue from one survey before any analysis, changing nothing but what reconcile sets
  - **FR:sweep.survey.no-agents** (P1): Command MUST NOT spend subagents on the survey
  - **FR:sweep.survey.skip** (P2): Command MUST skip the search and fetch the given PRs directly when `pr-numbers` is given
  - **FR:sweep.survey.query** (P2): Command MUST exclude paused PRs, and drafts on PRs awaiting review, in the survey query
  - **FR:sweep.survey.filter** (P1): Command MUST filter the query results for what the query can't express
    - **FR:sweep.survey.filter.draft** (P1): Command MUST drop draft PRs the user did not author unless `pr-numbers` names them
    - **FR:sweep.survey.filter.approved** (P1): Command MUST drop PRs the user already approved
    - **FR:sweep.survey.filter.clean** (P2): Command MUST skip the review pass for PRs carrying the user's `Clean at {head-sha}` review at the current head
      - **FR:sweep.survey.filter.clean.title** (P2): Command MUST still run the Title pass on a PR that carries the clean marker
  - **FR:sweep.survey.order** (P2): Command MUST order the queue by release label: blocker, then priority, then none, then stretch
    - **FR:sweep.survey.order.reviews-first** (P2): Command MUST work reviews before updates of the same priority
- **FR:sweep.wip** (P1): Command MUST NOT update a PR being updated by another agent
  > - @req FR:repo-labels/catalog.wip
  - **FR:sweep.wip.stale** (P1): Command MUST remove WIP from a PR with no commit for 24 hours and no session on its worktree
    - Sessions include local and remote ones
  - **FR:sweep.wip.filter** (P1): Command MUST filter out any PR that has a WIP label it did not apply
  - **FR:sweep.wip.start** (P1): Command MUST apply the WIP label when starting to sweep a PR
  - **FR:sweep.wip.finish** (P1): Command MUST remove the WIP label when a PR's pass ends, whether it succeeds or fails, before reconciling the PR
- **FR:sweep.route** (P1): Command MUST route each PR by the user's role
  - **FR:sweep.route.one-pass** (P1): Command MUST give each PR exactly one pass
  - **FR:sweep.route.same** (P1): Command MUST work a PR the same way whether or not it has the Autopilot or Blocked label
  - **FR:sweep.route.update** (P1): Command MUST run the update workflow on authored PRs with unresolved threads, failing checks, or conflicts
    - **FR:sweep.route.update.rebase** (P1): Command MUST rebase a PR onto its base branch only when the PR needs an already-merged commit to pass its gates, or when the rebase is the last step before the PR can merge
      - **FR:sweep.route.update.rebase.no-eager** (P1): Command MUST NOT rebase a PR just because it is behind or conflicting
      - **FR:sweep.route.update.rebase.no-handoff** (P1): Command MUST NOT skip a required rebase when skipping it would leave the action on the author
      - **FR:sweep.route.update.rebase.lease** (P1): Command MUST push a rebase with a lease
      - **FR:sweep.route.update.rebase.regenerate** (P2): Command MUST regenerate generated files when a rebase conflicts
      - **FR:sweep.route.update.rebase.merge-base** (P2): Command MUST use the merge-base to keep both sides' intent when a rebase conflicts
      - **FR:sweep.route.update.rebase.full-suite** (P2): Command MUST run the full typecheck and test suite after a rebase and before pushing it
      - **FR:sweep.route.update.rebase.stacked** (P2): Command MUST rebase a stacked PR's base first when the PR requires a rebase
    - **FR:sweep.route.update.no-merge-base** (P1): Command MUST NOT merge the base branch into a PR
    - **FR:sweep.route.update.push-first** (P1): Command MUST push the fix for a thread before resolving that thread
    - **FR:sweep.route.update.checks** (P2): Command MUST fix only code the PR touches when checks fail
      - **FR:sweep.route.update.checks.boy-scout** (P3): Command MAY fix code outside the PR when a human reviewer explicitly asks
    - **FR:sweep.route.update.local-ci** (P1): Command MUST, when the check source is `local`, or `remote-local` with CI reporting nothing, run the repository's CI steps locally on the head of a PR the user authored and post a local CI pass comment that names the head SHA only when every step passes
      > - @req FR:playbook-actions-git/github-pr-get.local-ci
      - **FR:sweep.route.update.local-ci.no-remote** (P1): Command MUST NOT wait for or fix GitHub checks when the check source is `local`, or `remote-local` with CI reporting nothing
    - **FR:sweep.route.update.loop** (P2): Command MUST run the loop workflow on an authored PR that needs a pr-loop pass it lacks, whether or not the PR has the Autopilot label
      > - @req FR:playbook-actions-git/github-pr-get.loop-review
      > - @req FR:autopilot.gates.loop
      > - @req FR:loop.@playbook
  - **FR:sweep.route.review** (P1): Command MUST run the review workflow on PRs awaiting the user's review
    - **FR:sweep.route.review.post** (P1): Command MUST post one `COMMENT` review per reviewed PR, with findings as line-level or file-level comments
    - **FR:sweep.route.review.no-body-comments** (P1): Command MUST NOT post findings as PR comments
      > - @req FR:review.post.body.no-repeat
- **FR:sweep.title** (P1): Command MUST ensure every PR title meets the changelog bar
  - Rationale: A merged subject becomes a permanent changelog line.
  - **FR:sweep.title.keep** (P1): Command MUST keep an accurate, clear, customer-ready subject that says what an end user can now do and where
    - The description is the subject without its type and scope prefix.
  - **FR:sweep.title.type** (P2): Command MUST keep the type and scope the PR has unless the diff contradicts them
  - **FR:sweep.title.pr-update** (P1): In a pr-update, Command MUST change a PR title below the bar to one that meets it
  - **FR:sweep.title.pr-review** (P1): In a pr-review, Command MUST propose a title that meets the bar for a PR title below it
    - The proposal is a file-level comment on the main (or first) changed file.
- **FR:sweep.thread** (P1): Command MUST classify each unresolved thread before acting on it
  - **FR:sweep.thread.confirmation** (P1): Command MUST resolve a thread whose last comment only confirms a fix
  - **FR:sweep.thread.closed** (P1): Command MUST leave a thread untouched when the user's own last comment defers to the reviewer
  - **FR:sweep.thread.escalated** (P1): Command MUST leave a thread untouched when its last comment carries 🧭
  - **FR:sweep.thread.stale** (P2): Command MUST resolve with evidence a thread that claims a fix is absent when the pushed head contains it
  - **FR:sweep.thread.open** (P1): Command MUST address a thread whose reviewer request stands unanswered
  - **FR:sweep.thread.default** (P2): Command MUST treat a thread of unclear class as an open request
  - **FR:sweep.thread.verify** (P1): Command MUST verify a reviewer's claim against the real code before acting on it
    - **FR:sweep.thread.verify.fix** (P2): Command MUST implement the best fix for a claim it verifies as valid
    - **FR:sweep.thread.verify.refute** (P2): Command MUST refute a claim it verifies as wrong in the thread with evidence
  - **FR:sweep.thread.gate** (P1): Command MUST NOT resolve or fix a thread whose root comment carries 🔒
    - **FR:sweep.thread.gate.respond** (P2): Command MUST respond to a 🔒 thread that asks something actionable and leave it unresolved
- **FR:sweep.autonomy** (P1): Command MUST apply only non-controversial fixes
  - **FR:sweep.autonomy.escalate** (P1): Command MUST escalate scope changes and design forks instead of guessing
    - **FR:sweep.autonomy.escalate.scope-creep** (P2): Command MUST escalate once a review keeps widening a partly done set of changes instead of absorbing each batch
    - **FR:sweep.autonomy.escalate.customer** (P1): Command MUST escalate changes that affect customers or system reliability
    - **FR:sweep.autonomy.escalate.interface** (P1): Command MUST escalate changes to a user interface, user experience, or public API
    - **FR:sweep.autonomy.escalate.risk** (P1): Command MUST escalate changes to security or legal posture
  - **FR:sweep.autonomy.report-only** (P1): Command MUST NOT post an escalation as a PR comment
    - **FR:sweep.autonomy.report-only.hand-back** (P2): Command MUST mark with 🧭 a reply on an authored PR that hands a question back to the user
  - **FR:sweep.autonomy.ask** (P1): Command MUST ask the user about every escalation through AUQ once all other work is done, in every execution mode
    > - @req AC:auq-standard
    - **FR:sweep.autonomy.ask.unattended** (P1): Command MUST leave escalations in the report only when no one can answer
  - **FR:sweep.autonomy.no-approve** (P1): Command MUST NOT approve a PR
  - ~~**FR:sweep.autonomy.no-merge**~~: [deprecated: FR:sweep.autonomy.merge-via-pr] Command MUST NOT merge a PR
  - **FR:sweep.autonomy.merge-via-pr** (P1): Command MUST NOT merge a PR except through the gates of `catalyst pr`
  - **FR:sweep.autonomy.no-label** (P1): Command MUST NOT add the Autopilot label to a PR unless the user asks it to
- **FR:sweep.safety** (P1): Command MUST isolate each PR in its own fresh worktree
  - **FR:sweep.safety.no-recycle** (P1): Command MUST NOT reuse a worktree or folder from an earlier pass
    - **FR:sweep.safety.no-recycle.exists** (P1): Command MUST pick a new unused path and continue the pass in the new worktree when the intended worktree path already exists
  - **FR:sweep.safety.busy** (P2): Command MUST defer a PR whose branch is checked out with uncommitted changes elsewhere
  - **FR:sweep.safety.preserve** (P1): Command MUST NOT discard or overwrite uncommitted work it did not create
  - **FR:sweep.safety.stash** (P1): Command MUST stash only in its own worktree for a PR whose WIP label this run added
    - **FR:sweep.safety.stash.main** (P1): Command MUST NOT stash in the main repository folder
  - **FR:sweep.safety.foreground** (P1): Command MUST run tests in the foreground
  - **FR:sweep.safety.fork** (P1): Command MUST NOT execute code from a fork PR by someone without write access to the repository unless the user confirms
    - **FR:sweep.safety.fork.unattended** (P1): Command MUST treat confirmation as declined when no one can answer
    - **FR:sweep.safety.fork.no-substitute** (P1): Command MUST NOT run a different command to execute a fork head whose confirmation was declined
    - **FR:sweep.safety.fork.report** (P2): Command MUST report that checks were not run locally when execution was declined
- **FR:sweep.agent** (P2): Command MUST run each PR's work in its own subagent
  - **FR:sweep.agent.carry** (P2): Command MUST carry forward only a PR's result summary, never its subagent transcript
- **FR:sweep.lifecycle** (P1): Command MUST reconcile every PR in scope
  > - @req FR:reconcile
  - **FR:sweep.lifecycle.before** (P1): Command MUST reconcile with `catalyst pr` before it reads a PR's state
  - **FR:sweep.lifecycle.after** (P1): Command MUST reconcile each PR after its last change to that PR and before the report
  - ~~**FR:sweep.lifecycle.skip-merge**~~: [deprecated: FR:sweep.lifecycle.plain] Command MUST reconcile with `catalyst pr --skip-merge`
    - ~~**FR:sweep.lifecycle.skip-merge.warn**~~: [deprecated: FR:sweep.lifecycle.plain] Command MUST say in its playbook that plain `catalyst pr` merges Autopilot PRs
  - **FR:sweep.lifecycle.plain** (P1): Command MUST reconcile with plain `catalyst pr`, never `--skip-merge`
    > - @req FR:autopilot.gates
  - **FR:sweep.lifecycle.hold** (P1): Command MUST fix the blocker `catalyst pr` reports on an Autopilot PR it authored
    > - @req FR:autopilot.gates.policy
    - **FR:sweep.lifecycle.hold.again** (P1): Command MUST run `catalyst pr` again after the fix
    - **FR:sweep.lifecycle.hold.behind** (P1): Command MUST rebase a PR that is `BEHIND` its base branch
    - **FR:sweep.lifecycle.hold.dirty** (P1): Command MUST rebase a PR that is `DIRTY`
      - **FR:sweep.lifecycle.hold.dirty.conflict** (P1): Command MUST resolve the conflict the rebase reports
    - **FR:sweep.lifecycle.hold.unstable** (P1): Command MUST fix the failing non-required check on a PR that is `UNSTABLE`
    - **FR:sweep.lifecycle.hold.blocked** (P1): Command MUST name the unmet rule when a PR stays `BLOCKED` after the other fixes
    - **FR:sweep.lifecycle.hold.unknown** (P2): Command MUST read an `UNKNOWN` state again after a short wait
      - **FR:sweep.lifecycle.hold.unknown.report** (P2): Command MUST report a state that is still `UNKNOWN` on the second read
    - **FR:sweep.lifecycle.hold.other** (P2): Command MUST report any other state that is not `CLEAN`, such as `DRAFT`
- **FR:sweep.converge** (P1): Command MUST publish the report, then re-survey and sweep any PR that still needs it
  - **FR:sweep.converge.ci-wait** (P1): Command MUST wait for checks on a PR it pushed to before ending the run
    - **FR:sweep.converge.ci-wait.timer** (P1): Command MUST set a background timer that wakes it to re-check the PR's checks, rather than blocking
    - **FR:sweep.converge.ci-wait.duration** (P2): Command MUST base the wait on how long the repository's recent successful checks took
    - **FR:sweep.converge.ci-wait.bound** (P1): Command MUST report a PR still pending after two waits as testing
  - **FR:sweep.converge.stall** (P1): Command MUST stop when a full pass makes no progress
  - **FR:sweep.converge.ceiling** (P1): Command MUST stop at 10 iterations
  - **FR:sweep.converge.stop** (P1): Command MUST stop only when nothing dispatchable remains for the user or a decision or permission block stops it
  - **FR:sweep.converge.no-stranded** (P1): Command MUST NOT end with a PR still assigned to the user for an action it could do itself
  - **FR:sweep.converge.permissions** (P1): Command MUST declare every command it needs in its allowed tools, so no sweep step is blocked by a permission prompt
    - **FR:sweep.converge.permissions.fail** (P1): Command MUST report a permission denial as a sweep failure, naming the exact command and the allowed-tools entry that would permit it
    - **FR:sweep.converge.permissions.no-bypass** (P1): Command MUST NOT work around a permission denial
  - **FR:sweep.converge.retry** (P2): Command MUST retry a denied or failed bulk `gh` call once as individual per-PR calls
- **FR:sweep.subagent.heartbeat** (P2): Command MUST require each subagent to show activity at least every 30 minutes
- **FR:sweep.subagent.check** (P2): Command MUST check subagent activity every 15 minutes
- **FR:sweep.subagent.stall** (P2): Command MUST stop a subagent with no activity for 45 minutes
  - **FR:sweep.subagent.stall.retry** (P2): Command MUST retry a stalled PR once from its breadcrumb
  - **FR:sweep.subagent.stall.stalled** (P2): Command MUST report a PR as `Stalled` when its retry fails or stalls
    - **FR:sweep.subagent.stall.stalled.decide** (P2): Command MUST report a `Stalled` PR as `Decide` with the next action to review it by hand
  - **FR:sweep.subagent.stall.reclaim** (P2): Command MUST claim a stalled PR again with the WIP label before retrying it
- **FR:sweep.subagent.breadcrumb** (P2): Command MUST write a per-PR breadcrumb state file outside the pass worktree
  - **FR:sweep.subagent.breadcrumb.read** (P2): Command MUST read a breadcrumb only when its head SHA matches the current PR head
  - **FR:sweep.subagent.breadcrumb.delete** (P2): Command MUST delete a breadcrumb when its PR's pass ends cleanly with no retry used
- **FR:sweep.retry.budget** (P2): Command MUST give each PR one retry in total, whether its subagent failed or stalled
- **FR:sweep.progress** (P2): Command MUST print one time-stamped table of PR numbers per state at each iteration and CI wait, omitting empty rows
- **FR:sweep.report** (P1): Command MUST report one table row per PR, decisions first
  - **FR:sweep.report.columns** (P1): Command MUST use the columns PR, Title, Status, and Next action
  - **FR:sweep.report.link** (P1): Command MUST link every PR number to the PR, without `#`
  - **FR:sweep.report.threads** (P1): Command MUST link each thread awaiting the user's answer in the PR's Next action
  - **FR:sweep.report.fresh** (P1): Command MUST refresh the status of any PR whose status is older than 10 minutes before reporting
  - **FR:sweep.report.remaining** (P2): Command MUST report how many PRs remain to sweep and how many are in progress
  - **FR:sweep.report.gaps** (P2): Command MUST list each tool, permission, or environment gap once
- **FR:sweep.output** (P1): Sweep report
  - PR table — one row per PR: linked number, title, status (`🧭 Decide`, `👀 Review`, `⏳ Author`, `⏳ Testing`, `✅ Ready`), next action
  - Progress — PRs still to sweep, PRs in progress
  - Gaps — deduplicated tool and environment gaps

### FR:labels: Get the repository's pull request label names

Playbook author needs the repository's name for each pull request lifecycle label, so a playbook reads and sets the labels the repository uses.

- **FR:labels.@playbook** (P2): Interface: `src/resources/playbooks/get-pull-request-labels.yaml`
- **FR:labels.config** (P1): Playbook MUST use the repository's label names from the label config
  > - @req FR:repo-labels/sync.config
  > - @req FR:repo-labels/catalog
- **FR:labels.missing** (P1): Playbook MUST return an empty name for a label the repository doesn't have
- **FR:labels.style** (P2): Playbook MUST use the simple names only when `labels.style` is `simple`
  > - @req FR:repo-labels/sync.config
  - **FR:labels.style.standard** (P2): Playbook MUST use the standard names for `key-value`, `custom`, or any other value
- **FR:labels.hashtags** (P2): Playbook MUST return a hash command for each label that has no handling of its own
  - Rationale: A playbook can turn a hashtag into a label
  > - @req FR:repo-labels/catalog
  - A label's hashtag is its catalog id: `needs-live-test`, `wont-fix`, `release-priority`
  - A label's hash command is its catalog id, except for Autopilot, Needs Review, Ready, and Finalized, which their own rules set

### FR:reconcile: Reconcile pull request labels and assignees

PR participants need each PR's labels and assignees to show its state and who acts next, so nobody has to read every PR to find what needs them.

- **FR:reconcile.@gh-action** (P1): Interface: `src/resources/templates/workflows/catalyst-pr.yml`, a GitHub Actions workflow that runs `catalyst pr {number}` for each PR, review, and comment event
  > - @req FR:reconcile.@playbook
- **FR:reconcile.@playbook** (P1): Interface: `src/resources/playbooks/reconcile-pull-request.yaml`
- **FR:reconcile.input** (P2):
  - `pr-number` (int) – the PR to reconcile
  - `dry-run` (bool?) – decide and report without changing anything; Default: false
  - `skip-checks` (string?) – comma-separated names of checks to ignore, added to the repository's `pullRequests.reconcile.skipChecks`
  - `skip-merge` (bool?) – reconcile labels and assignees but never merge; Default: false
- **FR:reconcile.yaml** (P1): Playbook MUST decide in YAML steps, with no script or AI step
  > - @req FR:playbook-actions-git/github-pr-get.derived
- **FR:reconcile.labels** (P1): Playbook MUST skip any step whose label the repository doesn't have
  > - @req FR:labels
- **FR:reconcile.open** (P1): Playbook MUST make no label or assignee change on a PR that isn't open
- **FR:reconcile.paused** (P1): Playbook MUST make no label or assignee change on a paused PR
  > - @req FR:repo-labels/catalog.paused
- **FR:reconcile.sync** (P1): Playbook MUST add each label below when its rule holds and remove it when its rule doesn't
  - **FR:reconcile.sync.needs-attention** (P1): Playbook MUST apply Needs Attention to a non-draft PR with a failed check or a thread waiting on the author
    > - @req FR:repo-labels/catalog.needs-attention
    > - @req FR:playbook-actions-git/github-pr-get.awaiting-author
    - **FR:reconcile.sync.needs-attention.info** (P2): Playbook MUST apply Needs Attention to any PR with an open request for information, even a draft
      > - @req FR:reconcile.hash-commands.needs-info
    - **FR:reconcile.sync.needs-attention.dead-base** (P2): Playbook MUST apply Needs Attention to any non-draft PR whose base branch is gone
      > - @req FR:playbook-actions-git/github-pr-get.base-gone
    - **FR:reconcile.sync.needs-attention.no-conflict** (P1): Playbook MUST NOT apply the Needs Attention label for a merge conflict alone
  - **FR:reconcile.sync.ready** (P1): Playbook MUST apply the Ready label to a non-draft PR whose approvals meet the repository's review rules
    > - @req FR:repo-labels/catalog.ready
    > - @req FR:playbook-actions-git/github-pr-get.approved
    - **FR:reconcile.sync.ready.approver** (P1): Playbook MUST count a code owner's approval as sign-off when code owners are configured
      > - @req FR:playbook-actions-git/github-pr-get.code-owner-approved
      - **FR:reconcile.sync.ready.approver.fallback** (P1): Playbook MUST count any human reviewer's approval as sign-off when no code owners are configured
    - **FR:reconcile.sync.ready.coexist** (P1): Playbook MUST apply the Ready label whether or not the Needs Attention label applies
    - **FR:reconcile.sync.ready.changes** (P1): Playbook MUST apply the Ready label only when no reviewer's latest review requests changes
    - **FR:reconcile.sync.ready.live-test** (P1): Playbook MUST NOT apply the Ready label to a PR with the Needs Live Test label
      > - @req FR:repo-labels/catalog.needs-live-test
  - **FR:reconcile.sync.needs-review** (P1): Playbook MUST apply Needs Review to a non-draft PR that gets neither Needs Attention nor Ready
    > - @req FR:repo-labels/catalog.needs-review
    - **FR:reconcile.sync.needs-review.live-test** (P1): Playbook MUST NOT apply Needs Review to an approved PR with the Needs Live Test label
    - **FR:reconcile.sync.needs-review.loop** (P2): Playbook MUST NOT apply Needs Review when a clean pr-loop stands in for human review: `loopReview` is true and the PR has no code owners and requires no review
      > - @req FR:playbook-actions-git/github-pr-get.loop-review
- **FR:reconcile.assignment** (P1): Playbook MUST assign the PR to whoever acts next
  > - @req FR:playbook-actions-git/github-pr-edit.assignees
  - **FR:reconcile.assignment.author** (P1): Playbook MUST assign only the author to a draft PR or one that needs attention
  - **FR:reconcile.assignment.ready** (P1): Playbook MUST assign the author and every pending code owner to a ready PR
    > - @req FR:playbook-actions-git/github-pr-get.pending-code-owners
  - **FR:reconcile.assignment.live-test** (P1): Playbook MUST assign the author and every pending code owner to any other PR with the Needs Live Test label
    > - @req FR:repo-labels/catalog.needs-live-test
  - **FR:reconcile.assignment.blocked** (P1): Playbook MUST leave a blocked PR's assignees unchanged, whatever else its state
    > - @req FR:repo-labels/catalog.blocked
  - **FR:reconcile.assignment.review** (P1): Playbook MUST assign every pending code owner to any other PR
    > - @req FR:playbook-actions-git/github-pr-get.pending-code-owners
- **FR:reconcile.hash-commands** (P2): Playbook MUST act on `#` hashtags in top-level PR comments, submitted reviews, and inline review comments, in any letter case
  > - @req FR:playbook-actions-git/github-pr-get.hash-commands
  - **FR:reconcile.hash-commands.line** (P1): Playbook MUST act only on a hashtag on a line that holds only hashtags
  - **FR:reconcile.hash-commands.agent** (P1): Playbook MUST ignore a comment that starts with `🤖 [AI]` or `⚛️ [Catalyst]`
  - **FR:reconcile.hash-commands.quote** (P1): Playbook MUST ignore a comment that quotes other text
  - **FR:reconcile.hash-commands.code** (P1): Playbook MUST ignore a hashtag in code
  - **FR:reconcile.hash-commands.revert** (P1): Playbook MUST ignore a hash command made before someone last undid its label change
    > - @req FR:playbook-actions-git/github-pr-get.labels-removed
  - **FR:reconcile.hash-commands.report** (P2): Playbook MUST show the link to the comment behind each label change a hash command makes
  - **FR:reconcile.hash-commands.autopilot** (P2): Playbook MUST apply the Autopilot label only when the PR author writes `#autopilot` in a top-level comment or submitted review
    > - @req FR:repo-labels/catalog.autopilot
  - **FR:reconcile.hash-commands.standard** (P2): Playbook MUST add a label when anyone writes its hashtag, if the repository has the label and the PR doesn't
    > - @req FR:labels.hashtags
  - **FR:reconcile.hash-commands.unsupported** (P1): Playbook MUST ignore `#ready`, `#finalized`, `#needs-review`
  - **FR:reconcile.hash-commands.paused** (P1): Playbook MUST stop after adding the labels hashtags ask for when `#paused` adds Paused or the PR already has it
    > - @req FR:reconcile.paused
  - **FR:reconcile.hash-commands.needs-info** (P2): Playbook MUST open a request for information when someone other than the author writes `#needs-info`
    - `#needs-attn` and `#needs-attention` are the same command
    - **FR:reconcile.hash-commands.needs-info.answer** (P2): Playbook MUST close the request when the author next comments, inline thread replies included
      > - @req FR:playbook-actions-git/github-pr-get.author-commented
    - **FR:reconcile.hash-commands.needs-info.triage** (P2): Playbook MUST remove Needs Triage from a PR with an open request for information
      > - @req FR:repo-labels/catalog.needs-triage
- **FR:reconcile.autopilot** (P1): Playbook MUST run the Autopilot playbook on every open PR, after it sets labels and assignees
  > - @req FR:autopilot.@playbook
  - **FR:reconcile.autopilot.finalized** (P1): Playbook MUST remove Finalized from a PR without the Autopilot label
    > - @req FR:repo-labels/catalog.finalized
- **FR:reconcile.merge-permission** (P1): Workflow MUST grant `contents: write` and `pull-requests: write`
  - Rationale: Autopilot merges with `GITHUB_TOKEN`, and a merge needs both.
  > - @req FR:autopilot.merge.identity.workflow
- **FR:reconcile.own-checks** (P1): Playbook MUST NOT count the reconcile workflow's own checks when it decides whether checks passed or are still running
  > - @req FR:reconcile.@gh-action
  > - @req FR:playbook-actions-git/github-pr-get.checks-passed
  - **FR:reconcile.own-checks.check-runs** (P2): Playbook MUST exclude the check runs it writes itself from the checks it counts
  - **FR:reconcile.own-checks.name** (P1): Playbook MUST count a check from another workflow file that has the reconcile workflow's name
- **FR:reconcile.check-runs** (P2): Playbook MUST write the `Threads resolved` and `Codeowner approved` check runs on the PR's head commit
  > - @req FR:playbook-actions-git/github-check-run.@action
  - **FR:reconcile.check-runs.threads** (P2): Playbook MUST pass `Threads resolved` when the PR has no unresolved review thread and fail it otherwise
  - **FR:reconcile.check-runs.codeowner** (P2): Playbook MUST pass `Codeowner approved` when code owners approved the PR and fail it otherwise
    > - @req FR:playbook-actions-git/github-pr-get.code-owner-approved
  - **FR:reconcile.check-runs.permission** (P2): Workflow MUST grant `checks: write`
    > - @req FR:reconcile.@gh-action
- **FR:reconcile.skip-checks** (P2): Playbook MUST ignore the checks named in Skip-Checks and in `pullRequests.reconcile.skipChecks` when it decides whether checks passed or failed
  > - @req FR:playbook-actions-git/github-pr-get.skip-checks
  > - @req FR:autopilot.skip-checks
- **FR:reconcile.dry-run** (P2): Playbook MUST display each label, assignee, check-run, and merge decision it would make when Dry-Run is set
  - **FR:reconcile.dry-run.unchanged** (P2): Playbook MUST leave the PR on GitHub as it is when Dry-Run is set
    > - @req FR:playbook-actions-git/github-pr-edit.dry-run
    > - @req FR:playbook-actions-git/github-pr-merge.dry-run
    > - @req FR:playbook-actions-git/github-check-run.dry-run
  - **FR:reconcile.dry-run.autopilot** (P2): Playbook MUST decide the Autopilot merge from the labels it would set when Dry-Run is set
    > - @req FR:autopilot.dry-run.labels
    > - @req FR:playbook-actions-git/github-pr-edit.dry-run.projected
- **FR:reconcile.skip-merge** (P1): Playbook MUST NOT merge the PR when Skip-Merge is set
  - **FR:reconcile.skip-merge.sync** (P1): Playbook MUST still set labels and assignees when Skip-Merge is set
  > - @req FR:autopilot.skip-merge
- **FR:reconcile.diagnostics** (P2): Playbook MUST write a diagnostics log of each run
  - The log holds the inputs, rule values, the rule that fired for each label, the checks left out, the changes, and the merge outcome
  - **FR:reconcile.diagnostics.partial** (P2): Playbook MUST write the log even when a step fails
  - **FR:reconcile.diagnostics.path** (P2): Playbook MUST write the log to `.xe/runs/pr-{pr-number}.md`
  - **FR:reconcile.diagnostics.summary** (P2): Workflow MUST append the log to the run's step summary, even when the run failed
    > - @req FR:reconcile.@gh-action
- **FR:reconcile.rerun** (P1): Workflow MUST re-run reconcile when a check suite, workflow, comment, or review event happens
  > - @req FR:reconcile.@gh-action
  - **FR:reconcile.rerun.number** (P1): Workflow MUST skip a completion that has no single PR
  - **FR:reconcile.rerun.no-loop** (P1): Workflow MUST run a completion only for another workflow's run or a review-event run of its own
    - **FR:reconcile.rerun.no-loop.actions** (P1): Workflow MUST run a check suite only when a GitHub App other than GitHub Actions created it
  - **FR:reconcile.rerun.comment** (P1): Workflow MUST run a comment event only when the comment has no `🤖 [AI]` or `⚛️ [Catalyst]` prefix
  - **FR:reconcile.rerun.group** (P1): Workflow MUST give a skipped run its own concurrency group
    - Rationale: A skipped run then never takes the queue slot of a run for the same PR
  - **FR:reconcile.rerun.review** (P1): Workflow MUST run a review event with `GITHUB_TOKEN` only
    - **FR:reconcile.rerun.review.merge** (P1): The follow-up run of the default branch's workflow file MUST be the run that merges
- **FR:reconcile.idempotent** (P2): Playbook MUST reach the same labels and assignees when run again on an unchanged PR
  > - @req FR:playbook-actions-git/github-pr-edit.idempotent
- **FR:reconcile.batch** (P2): Playbook MUST reconcile every open PR, or just the PR for the checked-out branch
  - Rationale: Participants don't look up PR numbers
  > - @req FR:reconcile.@playbook
- **FR:reconcile.batch.@playbook** (P2): Interface: `src/resources/playbooks/reconcile-pull-request-batch.yaml`
- **FR:reconcile.batch.input** (P2):
  - `pr-number` (int?) – the PR to reconcile
  - `all` (bool?) – reconcile every open PR; Default: false
  - `dry-run` (bool?) – decide and report without changing anything on GitHub; Default: false
  - `skip-checks` (string?) – comma-separated names of checks to ignore
  - `skip-merge` (bool?) – reconcile without merging any PR; Default: false
- **FR:reconcile.batch.default** (P2): Playbook MUST reconcile the PR for the checked-out branch when given neither a PR number nor All
  - **FR:reconcile.batch.default.none** (P2): Playbook MUST say the branch has no PR, and fail nothing, when it has none
- **FR:reconcile.batch.all** (P2): Playbook MUST reconcile every open PR, oldest first, when All is set
  - **FR:reconcile.batch.all.continue** (P2): Playbook MUST go on to the next PR when one fails
  - **FR:reconcile.batch.all.rows** (P2): Playbook MUST display one row per PR with its number and outcome
  - **FR:reconcile.batch.all.summary** (P2): Playbook MUST display a summary with the counts reconciled and failed
  - **FR:reconcile.batch.all.fail** (P2): Playbook MUST fail after the summary when any PR failed
- **FR:reconcile.batch.number** (P2): Playbook MUST reconcile only the given PR when given a PR number
  > - @req FR:reconcile.@playbook

### FR:retarget: Retarget stacked pull requests

PR author needs a stacked PR moved onto the base of the PR it was stacked on when that PR closes unmerged, so the stack doesn't point at a dead branch.

- **FR:retarget.@gh-action** (P2): Interface: `src/resources/templates/workflows/catalyst-pr-retarget.yml`, a GitHub Actions workflow that runs `catalyst pr retarget {number}` when a PR closes
  > - @req FR:retarget.@playbook
- **FR:retarget.@playbook** (P2): Interface: `src/resources/playbooks/retarget-pull-requests.yaml`
- **FR:retarget.input** (P2):
  - `pr-number` (int) – the closed PR
  - `dry-run` (bool?) – decide and report without changing anything; Default: false
- **FR:retarget.unmerged** (P2): Playbook MUST retarget only for a PR that closed without merging
- **FR:retarget.same-repository** (P2): Playbook MUST retarget only for a PR whose head branch is in the same repository
  > - @req FR:playbook-actions-git/github-pr-get.same-repository
- **FR:retarget.move** (P2): Playbook MUST move each open PR stacked on the closed PR onto the closed PR's base branch
  - A stacked PR has the closed PR's head branch as its base
  > - @req FR:playbook-actions-git/github-pr-edit.@action
  > - @req FR:playbook-actions-git/github-pr-list.@action
  - **FR:retarget.move.comment** (P2): Playbook MUST comment once on each PR it retargets, naming the old and new base
  - **FR:retarget.move.continue** (P2): Playbook MUST go on to the next stacked PR when one fails to retarget
  - **FR:retarget.move.fail** (P2): Playbook MUST fail after the last stacked PR when any failed to retarget
- **FR:retarget.long-lived** (P2): Playbook MUST retarget only for a PR whose head branch isn't long-lived
  - A long-lived branch is the default branch or one listed in `pullRequests.longLivedBranches`
  > - @req FR:playbook-actions-git/github-pr-get.head-long-lived

### FR:autopilot: Merge Autopilot pull requests

PR participants need an Autopilot PR merged as soon as it meets every merge gate, so it lands without anyone watching it.

- **FR:autopilot.@playbook** (P1): Interface: `src/resources/playbooks/autopilot-pull-request.yaml`
- **FR:autopilot.input** (P2):
  - `pr-number` (int) – the PR to check and merge
  - `dry-run` (bool?) – say whether the PR would merge without changing anything on GitHub; Default: false
  - `skip-checks` (string?) – comma-separated names of checks to ignore, added to the repository's `pullRequests.reconcile.skipChecks`
  - `projected-labels` (string?) – on a dry run, the labels the caller would leave on the PR, one per line
  - `skip-merge` (bool?) – check the gates and set Finalized but never merge; Default: false
- **FR:autopilot.yaml** (P1): Playbook MUST decide in YAML steps, with no script or AI step
  > - @req FR:playbook-actions-git/github-pr-get.derived
- **FR:autopilot.gates** (P1): Playbook MUST treat a PR as meeting its merge gates only when every gate below passes at its head
  - **FR:autopilot.gates.order** (P2): Playbook MUST check the gates in the order below and name the first one that fails
  - **FR:autopilot.gates.autopilot** (P1): Playbook MUST refuse a PR without the Autopilot label
    > - @req FR:repo-labels/catalog.autopilot
  - **FR:autopilot.gates.paused** (P1): Playbook MUST refuse a PR with the Paused label
    > - @req FR:repo-labels/catalog.paused
  - **FR:autopilot.gates.blocked** (P1): Playbook MUST refuse a PR with the Blocked label
    > - @req FR:repo-labels/catalog.blocked
  - **FR:autopilot.gates.needs-live-test** (P1): Playbook MUST refuse a PR with the Needs Live Test label
    > - @req FR:repo-labels/catalog.needs-live-test
  - **FR:autopilot.gates.needs-pr-loop** (P1): Playbook MUST refuse a PR with the Needs PR Loop label
    > - @req FR:repo-labels/catalog.needs-pr-loop
  - **FR:autopilot.gates.wip** (P1): Playbook MUST refuse a PR with the WIP label
    > - @req FR:repo-labels/catalog.wip
  - **FR:autopilot.gates.draft** (P1): Playbook MUST refuse a draft PR
  - **FR:autopilot.gates.merge-state** (P1): Playbook MUST refuse a PR unless GitHub reports its merge state as `CLEAN`, `HAS_HOOKS`, or `UNSTABLE`
  - **FR:autopilot.gates.checks** (P1): Playbook MUST refuse a PR with a check that failed or is still running
    > - @req FR:playbook-actions-git/github-pr-get.checks-passed
    - **FR:autopilot.gates.checks.named** (P1): Playbook MUST specify failed checks in return message
      > - @req FR:playbook-actions-git/github-pr-get.checks-blocking
    - **FR:autopilot.gates.checks.local** (P1): Playbook MUST refuse a PR without a local CI pass comment when the check source is `local`, or `remote-local` with CI reporting nothing, and the comment can't be added
      > - @req FR:playbook-actions-git/github-pr-get.local-ci
  - **FR:autopilot.gates.changes-requested** (P1): Playbook MUST refuse a PR when a reviewer's latest review requests changes
    > - @req FR:playbook-actions-git/github-pr-get.changes-requested
  - **FR:autopilot.gates.approval** (P1): Playbook MUST refuse a PR whose approvals don't meet the review rules the repository sets for the base branch
    > - @req FR:playbook-actions-git/github-pr-get.approved
    > - @req FR:playbook-actions-git/github-pr-get.review-required
  - **FR:autopilot.gates.code-owner** (P1): Playbook MUST refuse a PR when a changed file has a code owner but none of its owners approved
    > - @req FR:playbook-actions-git/github-pr-get.code-owner-approved
  - **FR:autopilot.gates.loop** (P2): Playbook MUST refuse a PR without a pr-loop pass comment when a clean pr-loop is required
    > - @req FR:playbook-actions-git/github-pr-get.loop-review
    > - @req FR:playbook-actions-git/github-pr-get.loop-review.pass
  - **FR:autopilot.gates.threads** (P1): Playbook MUST refuse a PR with an unresolved review thread
  - **FR:autopilot.gates.needs-attention** (P1): Playbook MUST refuse a PR with the Needs Attention label
    > - @req FR:repo-labels/catalog.needs-attention
    > - @req FR:reconcile.sync.needs-attention.info
  - **FR:autopilot.gates.policy** (P1): Playbook MUST refuse a PR that fails a policy gate below
    > - @req FR:playbook-actions-git/github-pr-gates.@action
    - **FR:autopilot.gates.policy.excluded** (P1): Playbook MUST refuse a PR in a repository on the never-merge list
      > - @req FR:playbook-actions-git/github-pr-gates.excluded
    - **FR:autopilot.gates.policy.code-owner** (P1): Playbook MUST refuse a PR without a human approval when anyone but the author owns a changed file
      > - @req FR:playbook-actions-git/github-pr-gates.code-owners
      - **FR:autopilot.gates.policy.code-owner.author** (P1): Playbook MUST skip this gate when no changed file has an owner other than the author
        > - @req FR:playbook-actions-git/github-pr-gates.code-owners.author
    - **FR:autopilot.gates.policy.waiver** (P1): Playbook MUST skip the code-owner approval gates for an inactive published PR in an approval-waiver repository
      > - @req FR:playbook-actions-git/github-pr-gates.waiver
    - **FR:autopilot.gates.policy.checks** (P1): Playbook MUST refuse a PR with a required check that is pending, failed, cancelled, or skipped
      > - @req FR:playbook-actions-git/github-pr-gates.required-checks
    - **FR:autopilot.gates.policy.playwright** (P1): Playbook MUST refuse a PR whose repository Playwright tests fail or log a console error
      > - @req FR:playbook-actions-git/github-pr-gates.playwright
    - **FR:autopilot.gates.policy.catalyst-check** (P1): Playbook MUST refuse a PR when `npx catalyst check` returns an error
      > - @req FR:playbook-actions-git/github-pr-gates.catalyst-check
      - **FR:autopilot.gates.policy.catalyst-check.strict** (P2): Playbook MUST also refuse the PR on a warning when `pullRequests.merge.strictCheck` is `true`
    - **FR:autopilot.gates.policy.tests** (P1): Playbook MUST run the tests only for an Autopilot PR from its merge identity that meets every other gate
      - Code-owner approval or its waiver is one of the other gates
      > - @req FR:playbook-actions-git/github-pr-gates.verified
      > - @req FR:playbook-actions-git/github-pr-gates.tests.after-code-owners
      > - @req FR:autopilot.merge.identity
  - **FR:autopilot.gates.custom** (P2): [deferred] Playbook MUST refuse a PR that misses an extra gate the repository adds; none are added by default
- **FR:autopilot.skip-checks** (P2): Playbook MUST ignore the checks named in Skip-Checks, in its own read and in the merge
  > - @req FR:merge.skip-checks
- **FR:autopilot.local-ci** (P1): Playbook MUST add a missing local CI pass comment itself, by running the repository's CI locally, before it checks the gates
  > - @req FR:playbook-actions-git/github-pr-local-ci.run
  > - @req FR:playbook-actions-git/github-pr-local-ci.pass-comment
  - **FR:autopilot.local-ci.run** (P1): Playbook MUST run the local CI action and read the PR again when the merge identity holds and the PR needs the comment
  - **FR:autopilot.local-ci.dry-run** (P2): Playbook MUST NOT run CI or post the comment when Dry-Run is set
    > - @req FR:playbook-actions-git/github-pr-local-ci.dry-run
- **FR:autopilot.dry-run** (P2): Playbook MUST leave the PR's labels and merge state on GitHub as they are when Dry-Run is set
  > - @req FR:merge.dry-run
  - **FR:autopilot.dry-run.labels** (P2): Playbook MUST check the gates against Planned-Labels instead of the PR's labels when Dry-Run is set and Planned-Labels is given
- **FR:autopilot.skip-merge** (P1): Playbook MUST NOT merge the PR when Skip-Merge is set
  - **FR:autopilot.skip-merge.result** (P2): Playbook MUST return a code that says the merge was skipped when every gate passes
  - **FR:autopilot.skip-merge.hold** (P1): Playbook MUST still return the first refused gate when Skip-Merge is set
- **FR:autopilot.finalized** (P1): Playbook MUST apply Finalized to a PR that meets its merge gates and remove it from any other PR
  > - @req FR:repo-labels/catalog.finalized
  - **FR:autopilot.finalized.unverified** (P1): Playbook MUST keep Finalized as is when only the tests hold a PR by another user
- **FR:autopilot.merge** (P1): Playbook MUST merge a PR that meets its merge gates, using the merge playbook
  > - @req FR:merge.@playbook
  - **FR:autopilot.merge.identity** (P1): Playbook MUST merge only a PR its merge identity authored
    - The merge identity is the signed-in GitHub user, or, in a GitHub Actions run whose token has no user (`GITHUB_TOKEN`), the workflow acting for the PR author
    > - @req FR:playbook-actions-git/$pull-request
    - **FR:autopilot.merge.identity.workflow** (P1): Playbook MUST let a token with no user merge only a PR from the same repository
      - Rationale: With no signed-in user there is no author match. The author's consent is the Autopilot label, so the label counts only when the author, or the workflow acting on the author's `#autopilot` comment, applied it last; a label from anyone else does not.
      - Trade-off: A merge by `GITHUB_TOKEN` starts no further workflow runs, so a `push` workflow on the base branch (CI, release, deploy) does not run for it. A repository that needs those runs sets the optional `CATALYST_TOKEN` secret, which merges as that user.
      - Trade-off: The workflow needs `contents: write` and `pull-requests: write`.
      - Branch protection and required reviews bind every Autopilot merge. Catalyst never merges with `--admin`, so neither `GITHUB_TOKEN` nor `CATALYST_TOKEN` bypasses them.
      - Trade-off: A fork PR never merges this way; its head branch is not in the repository.
      > - @req FR:playbook-actions-git/github-pr-get.workflow-token
      > - @req FR:playbook-actions-git/github-pr-get.same-repository
      - **FR:autopilot.merge.identity.workflow.label** (P1): Playbook MUST let it merge only when the author or the workflow applied the Autopilot label last
        > - @req FR:playbook-actions-git/github-pr-get.labeled-by
        - **FR:autopilot.merge.identity.workflow.bot** (P1): Playbook MUST count a label from the workflow only when the author wrote `#autopilot` after the label was last removed
          - Rationale: Each workflow on `GITHUB_TOKEN` labels as `github-actions[bot]`, so the bot login alone is not the author's consent.
          > - @req FR:playbook-actions-git/github-pr-get.hash-commands
          > - @req FR:playbook-actions-git/github-pr-get.labels-removed
  - **FR:autopilot.merge.head-sha** (P1): Playbook MUST merge only the head commit it read
    > - @req FR:merge.input
  - **FR:autopilot.merge.hold** (P2): Playbook MUST display and return why a PR doesn't merge: its first refused gate, or a different author
  - **FR:autopilot.merge.waiver** (P1): Playbook MUST tell the merge to skip the code-owner rule when the approval waiver applied
    > - @req FR:merge.input
- **FR:autopilot.result** (P2): Playbook MUST return a code and message that say whether it merged the PR and, if not, why
  > - @req FR:merge.result
  - Each gate has its own code, in gate order:
    - `PullRequestNotAutopilot`
    - `PullRequestPaused`
    - `PullRequestBlocked`
    - `PullRequestNeedsLiveTest`
    - `PullRequestNeedsPrLoop`
    - `PullRequestBusy`
    - `PullRequestNotPublished`
    - `PullRequestNotMergeable`
    - `PullRequestChecksNotPassing`
    - `PullRequestChangesRequested`
    - `PullRequestNotApproved`
    - `PullRequestNotCodeOwnerApproved`
    - `PullRequestNotLooped`
    - `PullRequestHasUnresolvedThreads`
    - `PullRequestNeedsAttention`
    - Each policy gate's own code, after those
  - `NotPullRequestAuthor` when the merge identity did not open the PR; otherwise the merge playbook's code

### FR:merge: Merge a pull request

PR participants need a ready pull request merged by a script under the standard merge rules, so a merge never depends on AI judgment and never skips a rule.

- **FR:merge.@playbook** (P1): Interface: `src/resources/playbooks/merge-pull-request.yaml`
- **FR:merge.input** (P2):
  - `pr-number` (int) – the PR to merge
  - `sha` (string?) – the head commit the caller checked; the merge is refused when the PR has moved past it
  - `dry-run` (bool?) – say whether the PR would merge without merging it; Default: false
  - `retry-delay-seconds` (number?) – seconds to wait between merge attempts; Default: 5
  - `skip-checks` (string?) – comma-separated names of checks to ignore, added to the repository's `pullRequests.reconcile.skipChecks`
  - `code-owner-waived` (bool?) – skip the code-owner rule; set only when the Autopilot approval waiver applied
- **FR:merge.squash** (P1): Playbook MUST squash-merge the PR when every standard merge rule holds
  > - @req FR:playbook-actions-git/github-pr-merge.gates
  > - @req FR:playbook-actions-git/github-pr-merge.head-sha
  > - @req FR:playbook-actions-git/github-pr-merge.no-bypass
  > - @req FR:playbook-actions-git/github-pr-merge.trailers
- **FR:merge.hold** (P1): Playbook MUST hold the merge, on every attempt, while the PR has the Paused or WIP label
  > - @req FR:playbook-actions-git/github-pr-merge.hold-labels
- **FR:merge.retry** (P1): Playbook MUST retry a merge that fails for a reason GitHub clears on its own
  > - @req FR:playbook-actions-git/github-pr-merge.retry
- **FR:merge.already-merged** (P1): Playbook MUST report a PR that is already merged as merged
  > - @req FR:playbook-actions-git/github-pr-merge.already-merged
- **FR:merge.dry-run** (P2): Playbook MUST report whether the PR would merge when Dry-Run is set
  > - @req FR:playbook-actions-git/github-pr-merge.dry-run
- **FR:merge.skip-checks** (P2): Playbook MUST ignore the checks named in Skip-Checks on every merge attempt
  > - @req FR:playbook-actions-git/github-pr-merge.skip-checks
- **FR:merge.no-fail** (P1): Playbook MUST NOT fail the calling workflow when a merge is refused
  > - @req FR:playbook-actions-git/github-pr-merge.refused
  - **FR:merge.no-fail.comment** (P1): Playbook MUST post the reason and code of a merge GitHub rejects as a PR comment
- **FR:merge.result** (P2): Playbook MUST return a code and message that say whether it merged the PR and, if not, why
  > - @req FR:playbook-actions-git/$pr-merge-result
  - `PullRequestMerged` when it merged the PR; otherwise the code `github-pr-merge` or its error gives

## Data Model

- **FR:$comment-marker** (P1): **`CommentMarker`** — The hidden first line of a comment Catalyst posts, as `<!-- catalyst:comment {fields} -->`.
  - `v` (number) — Format version; `1` today
  - `type` (string) — What the comment is
    - Allowed: Review (review body or finding thread), Reply (answer in a thread), Status (any other status or summary comment), CI (local CI pass), Loop (pr-loop pass)
  - `severity` (string?) — How serious a finding is; only on type Review finding threads
    - Allowed: Blocker, ShouldFix, Suggestion
  - `platform` (string) — The PascalCase `ai-platform` that posted the comment, such as `Claude`; `AI` when unknown

## Architecture Constraints

- **AC:markdown-playbooks**: Playbooks are standalone markdown instructions for AI agents, not YAML engine playbooks — no dependency on the playbook-engine runtime
- **AC:auq-standard**: All user interactions MUST follow the AUQ standard (`node_modules/@xerilium/catalyst/standards/auq.md`)
  > - @req FR:context-storage/standards.auq

- **AC:plain-titles**: PR titles, commit message subjects, issue titles and discussion titles MUST stay plain so changelogs and issue lists carry no AI marker. Playbooks and templates MUST NOT tell an agent to put `🤖 [AI]` or `⚛️ [Catalyst]` there (the marker belongs only in comment and body text), and playbooks that post comments or create PRs, commits or issues MUST say so

## External Dependencies

- GitHub Actions — runs the `catalyst-pr.yml` workflow in the user's repository
- GitHub CLI (`gh`) — required for PR operations not covered by catalyst-github (e.g., `gh pr checkout`)
