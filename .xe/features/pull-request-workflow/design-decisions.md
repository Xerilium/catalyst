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

- **Guard only in the workflow**: `catalyst pr-retarget` runs outside the workflow too.

## Leave out failed jobs that never started

**Decision**: A failed GitHub Actions job that ran no steps is left out of the check facts, and the diagnostics log names each check left out.

**Date**: 2026-11-19

**Why**: Such a job never started, so its failure says nothing about the PR. GitHub's branch protection still blocks a required check that failed, so Autopilot can't merge past it.

**Rejected**:

- **Count it as failed**: A runner hiccup would hold every PR it touched until someone re-ran it.

## Autonomous means unattended, with one Reactor-shaped escalation block

**Decision**: Under `autonomous`, pr-sweep, pr-update, pr-review, and pr-loop never ask. They take the safe default, report a denied command once, wait on pending checks, and end the report with one `REACTOR-QUESTION: {summary}` line plus a fenced `json reactor-question` block (`questions[]` of `question`, `context`, `options[{label, action}]`, `allowText`, plus `id` and `pr` so answers can name them). A sweep with no mode set stays attended: it asks its escalations through AUQ when someone can answer. A `CATALYST_DRIVER` env var of any value switches on driver rules (no WIP step, no `npx catalyst pr`, driver trailer, fixed headings, `{DRIVER}-FOLLOWUP` and `{DRIVER}-BLOCKED-BY` lines).

**Date**: 2026-12-25

**Why**: An outside driver starts the command with only `autonomous` and parses the report with no wrapper prompt. Keeping the driver's existing block shape means no parser change; `id` and `pr` are additive and let `json reactor-answers` resolve a question in the next run. Keeping the unset sweep attended leaves people running it by hand with their end-of-run questions. Driver rules key off an env var, not a name, so any driver can use them.

**Rejected**:

- **A Catalyst-named block (`CATALYST-ESCALATION`)**: Forces every driver parser to change for no gain.
- **Make the sweep default unattended**: Hides questions from people running it by hand.
- **Skip the merge with `--skip-merge`**: The flag hides the real fix; the driver mode skips the step itself.
