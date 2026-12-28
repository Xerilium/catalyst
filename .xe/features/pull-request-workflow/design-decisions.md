# Design Decisions: Pull Request Workflow

> [INSTRUCTIONS]
> Record design rationale — what was decided, why, and what was rejected. Created when significant decisions are made during any phase (spec, planning, implementation). Each H2 is one decision.
>
> - Feature decisions → `.xe/features/{feature-id}/design-decisions.md`
> - Product/architecture decisions → `.xe/features/design-decisions.md`

## Ask the user when a pending review blocks replies

**Decision**: When the executing account has an unsubmitted review on the PR, ask the user to submit or discard it, continue with one unthreaded comment, or cancel. Review and loop offer only submit/discard or cancel.

**Date**: 2026-10-20

**Why**: GitHub allows one pending review per user per PR, so every threaded reply and every new review fails with `422` until the draft is cleared. The draft belongs to the user, and clearing it restores threading, so the user should decide rather than the agent assuming a degraded path. Review and loop post reviews, which an unthreaded comment can't replace.

**Rejected**:

- **Always degrade to an unthreaded comment**: Assumes the user's intent and loses thread placement when a one-click fix exists.
- **Retry with backoff**: The `422` is a state conflict, not a transient fault.
- **Submit or discard the draft automatically**: Publishes or destroys the user's unsent comments.

**Evidence**: Observed during `/catalyst:pr-update 126` — every reply returned `422` `user_id can only have one pending review per pull request`.

## Detect with a PENDING-filtered reviews count

**Decision**: Add `reviews(states: [PENDING], first: 1) { totalCount }` to the existing thread query.

**Date**: 2026-10-20

**Why**: GitHub shows pending reviews only to their author, so any count above zero is the executing account's draft. No login comparison, no pagination, no extra round trip.

**Rejected**:

- **Fetch all reviews and compare `author.login` to `viewer.login`**: More tokens and needs pagination past 100 reviews.

## Turn on Autopilot and ask for information with hash commands

**Decision**: People steer a PR with hashtags on a line of their own in a top-level comment or review: `#autopilot` from the author applies the Autopilot label; `#needs-info` from anyone else asks the author for information. `github-pr-get` finds the hashtags; the reconcile playbook decides what they do.

**Date**: 2026-11-14

**Why**: Agents post under the author's login, so login alone can't tell a person from an agent; the AI-prefix and quote rules stop an agent reply that mentions a tag. Reconcile reads every comment on each run, so a hash command older than the undo of its change is ignored; otherwise a label someone removed would come back. Playbook expressions can't parse text, so the action finds the hashtags.

**Rejected**:

- **Match a hashtag anywhere in the text**: A sentence about Autopilot would turn it on.
- **Read inline comments and thread replies**: Easy to trigger by accident while answering a reviewer.
- **Let anyone with write access turn on Autopilot**: Autopilot lets automation merge; only the author opts a PR in.
- **A config switch to turn hash commands off**: Each one needs a deliberate line, and a repository without the label already skips it.
- **Decide who may run a hash command in `github-pr-get`**: The action reports facts; reconcile owns the rules.
- **Keep Needs Attention from `#needs-info` until someone removes it**: The author would have to remove it by hand after answering.

## Check the Autopilot merge gates from one table

**Decision**: The Autopilot playbook lists its merge gates in one table, each with its code and message, and checks them in order. Both the Autopilot and merge playbooks return their result as `code` and `message` outputs.

**Date**: 2026-11-14

**Why**: Adding or changing a gate is one table row. A playbook or function caller gets only the outputs of the call, not the code and message its `return` sets, so the result has to go in the outputs (#245).

**Rejected**:

- **One expression for every gate**: Hard to read and change.
- **One `if` and `return` per gate**: Repeats the same three lines for each gate.
- **A function per gate type**: A `return` inside a function ends only that function, so the caller would still need an `if` per gate.
- **Set `code` and `message` on `return` only**: No caller can read them.

## Retarget only stacks that GitHub leaves behind

**Decision**: Retarget acts only on a PR that closed without merging, from a head branch in the same repository that isn't long-lived.

**Date**: 2026-11-19

**Why**: GitHub already retargets the PRs stacked on a merged PR when it deletes the branch. A fork's branch name says nothing about this repository's branches, so a fork PR named like a real branch would move unrelated PRs.

**Rejected**:

- **Guard only in the workflow**: `catalyst pr retarget` runs outside the workflow too.

## Leave out failed jobs that never started

**Decision**: A failed GitHub Actions job that ran no steps is left out of the check facts, and the diagnostics log names each check left out.

**Date**: 2026-11-19

**Why**: Such a job never started, so its failure says nothing about the PR. GitHub's branch protection still blocks a required check that failed, so Autopilot can't merge past it.

**Rejected**:

- **Count it as failed**: A runner hiccup would hold every PR it touched until someone re-ran it.

## PR state has no feature of its own

**Decision**: `pull-request-workflow` owns the state comment format, `cli-pr` owns the command, and `playbook-actions-git` owns the actions and data model.

**Date**: 2026-12-31

**Why**: It is the split the comment marker already uses: the workflow owns the format of a PR comment Catalyst posts, `cli-pr` the command, and the actions feature the GitHub I/O. A `pr-state` feature matched no naming pattern.

**Rejected**: A `pull-request-context` feature (`*-context` features define documents and templates, not a runtime comment); keeping `pr-state`.

## No format document and no library export

**Decision**: The requirements define the format, and `--help` shows the patch shape. The package exports no library entry point.

**Date**: 2026-12-31

**Why**: A separate format file restated the requirements, nothing loaded it, and it could drift from them. A Node export adds a public API before anyone needs it.

**Rejected**: A format file in the feature folder or `docs/`; a template; an XML schema.

## PR state lives in one PR comment, not in the repository

**Decision**: Store each PR's state in one PR conversation comment, edited in place.

**Date**: 2026-12-17

**Why**: Cloud sessions and outside programs often have no checkout. A comment needs only the GitHub API, reviewers see it on the PR, and it goes away with nothing to clean up in the repository.

**Rejected**: A file in the PR branch (needs a checkout and a commit per write, and pollutes the diff); the PR body (the author owns it, and edits clash with theirs); a new comment per write (spams the PR and makes "current state" ambiguous); an outside store (a new service to run and secure).

## Hidden JSON is the source of truth; the markdown is a view

**Decision**: Keep the state as JSON in a hidden HTML comment at the end of the body. Render a readable markdown view above it. Readers parse only the JSON.

**Date**: 2026-12-17

**Why**: Idempotent merges need stable item IDs and typed fields. Markdown cannot carry them reliably, and people may edit it. The view costs space, so the body budget covers both.

**Rejected**: Markdown sections with per-section markers (no stable IDs, fragile to human edits); JSON only (reviewers cannot read it).

## Trust a state comment only from a repository insider or a bot

**Decision**: A reader takes the oldest marker comment whose author association is `OWNER`, `MEMBER`, or `COLLABORATOR`, or whose author is a bot.

**Date**: 2026-12-17

**Why**: Anyone who can comment on a PR can paste the marker. Trusting any marker lets an outsider plant false decisions that agents then act on. Limiting to the current `gh` user would break the shared, multi-writer contract.

**Rejected**: Marker only (spoofable); current user only (each tool would see a different state).

## Concurrency uses read, merge, re-check, write, verify

**Decision**: A writer reads the comment, merges its patch, reads again just before the edit, merges again when `updated_at` changed, writes, then reads back to confirm its revision. It retries up to 3 times.

**Date**: 2026-12-17

**Why**: GitHub issue comment edits have no ETag or conditional update, so a stale write cannot be rejected by the server. Section-level, item-level merges keep both writers' changes in the common case.

**Rejected**: ETag or `If-Match` (not supported for comment edits); plain last-write-wins (silently drops a concurrent writer's items).

## PR state is not a rollout; it links to one

**Decision**: Keep PR state separate from rollout files. In a Catalyst repository, the state's `rollout` field links to the rollout file. The state never copies its content.

**Date**: 2026-12-17

**Why**: A rollout is a local markdown file written by one agent and deleted when the work is done. PR state is a shared remote comment, written by many tools and kept after merge, so it needs JSON, stable item IDs, and merge rules. One owner per fact avoids two copies that drift.

**Rejected**: Reusing the rollout structure (wrong lifecycle and writers); copying Active State into the comment (two owners); making a rollout section the source (needs a checkout).

## Closing is a patch, not a flag

**Decision**: No `--close` flag. A patch of `{"status":"closed"}` closes the state, and the set action closes it when the PR is merged or closed.

**Date**: 2026-12-17

**Why**: One way to do one thing. The flag duplicated the patch.

**Rejected**: A separate close flag or action.

## Driver fields are named schema fields, not prose

**Decision**: Keep `phase`, `owner`, `blockers`, and `lastSweep` as named fields. A patch that sets them wrong fails and writes nothing. `phase` and `lastSweep.outcome` use closed lists; `owner` is a role, never a login.

**Date**: 2026-12-27

**Why**: An outside driver needs to branch on state without parsing text. The generic "any other field" merge accepted any shape, so each writer could drift.

**Rejected**: Read the last report text (not machine-readable); free-form `phase` (drivers cannot branch on it); a login in `owner` (personal data in a shared comment).

## Keep the `catalyst:pr-state` marker; do not reuse `catalyst:comment`

**Decision**: The state comment keeps its own marker, `<!-- catalyst:pr-state v=1 -->`. It does not adopt the `catalyst:comment type=…` marker that PR comments carry.

**Date**: 2026-12-27

**Why**: The two markers serve different readers. A `catalyst:comment` marks one posted event (Review, Reply, Status, CI, Loop) so sweeps and loops can recognize their own comments. The state comment is one edited-in-place record that readers find by the oldest trusted marker, then parse from a data block. A `type=State` would also make the record depend on the event marker format, and a reader that scans for `catalyst:comment` would start treating the record as an event. The two never match each other's first line.

**Rejected**: `type=State` on `catalyst:comment` (couples a mutable record to the event marker and its `type` list); one shared marker prefix with two sub-formats (no reader gains from it).
