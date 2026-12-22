---
id: reactor/queue
title: Reactor Queue
description: Library that sorts the owner's open pull requests into attention groups, in one order, one next step each.
dependencies:
  - cli-pr-report
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor Queue

## Purpose

Answer "what must I do now, in order" from GitHub state, agent reports, and the owner's own actions, so every reader shows the same board. The grouping rules of the owner's PR board live here and nowhere else.

## Scenarios

### FR:list: See what to do now

Project Maintainer needs one ordered list of every PR in scope, grouped by what they do next, so that they act on each in turn without reading GitHub.

- **FR:list.@cli** (P2): Interface: `catalyst-queue queue [--json] [--md] [--config <file>]`, the library's own bin; `--config` reads policy keys from the file instead of Genesis config
  - **FR:list.@cli.config** (P2): Command MUST exit 2 with usage when `--config` has no file after it
- **FR:list.input** (P1): Saved actions (@req FR:$pr-action) and comments (@req FR:$pr-comment) — the owner's marks, taken with the facts and applied in the groups
- **FR:list.group** (P1): Queue MUST give each row exactly one group
  > - @req FR:groups.first
- **FR:list.action** (P1): Queue MUST give each row exactly one action
  - **FR:list.action.set** (P1): Queue MUST pick the action from `autopilot`, `publish`, `approve`, `signoff`, `decide`, and `validate`
  - **FR:list.action.only** (P1): Queue MUST show the action as the only status word of a row
- **FR:list.order** (P1): Queue MUST order rows by group, in the order of `FR:groups.first`, then by each group's own sort key
  > - @req FR:policy.minutes
  - **FR:list.order.tie** (P2): Queue MUST break equal keys by owner minutes, then collection order, then first repos, then oldest PR
  - **FR:list.order.unknown** (P2): Queue MUST sort a PR with unknown spec lines after PRs with the same key
- **FR:list.reason** (P1): Queue MUST give each row a reason of fewer than 10 words
  - **FR:list.reason.once** (P1): Queue MUST render each reason once for every reader
  - **FR:list.reason.words** (P2): Queue MUST omit the words hold, escalate, and blocked from a reason
- **FR:list.json** (P1): Command MUST print the queue as JSON when `--json` is set
- **FR:list.md** (P2): Command MUST print markdown when `--md` is set
  - **FR:list.md.table** (P2): Markdown MUST show one table of rank, linked PR, action, reason, and minutes
  - ~~**FR:list.md.footer.live**~~: [deprecated: FR:groups.live.checklist] Markdown MUST end with one `Pending live review` line that links each PR
  - **FR:list.md.footer.stalled** (P2): Markdown MUST end with one line that counts the stalled rows
  - **FR:list.md.footer.hidden** (P2): Markdown MUST follow with one line that counts the PRs the policy keeps off the list
  - **FR:list.md.footer.unread** (P2): Markdown MUST follow with one line that counts the PRs that could not be read when `unread` is set
- **FR:list.exit** (P2): Command MUST exit non-zero with a message when the token or the read fails

### FR:groups: Know what each PR needs from me

Project Maintainer needs each PR sorted by the step it waits on so that group order is attention order.

- **FR:groups.first** (P1): Queue MUST place each PR in the first group it fits, tried in this order:
  - Queued for AI, when the owner set an action or comment (`FR:groups.pending`)
  - Paused
  - Needs decision
  - Needs live test, by label or by the owner's own live validation checklist (`FR:groups.live.checklist`)
  - The remaining groups, by who wrote the PR
- **FR:groups.tree** (P1): Queue MUST place every PR in one leaf group, and MUST define each leaf under one parent or alone, in this order:
  - Pinned
  - Queued for AI
  - Needs review: Draft review, Publish draft review, Recommend: Approve, Recommend: Request changes, Not reviewed
  - Needs decision
  - Needs live test
  - My WIP
  - Needs Autopilot: Approved by others, Needs attention, Pending review, Draft
  - Paused: Paused, Snoozed
  - Waiting on others: Approved, Needs review, Pending changes, Recommend: Wait for changes, WIP, Draft
  - Does not fit a group
  - **FR:groups.tree.id** (P2): Row MUST carry the leaf id in `group`, and MUST NOT carry a parent, since the tree fixes the parent of each leaf
    - Leaf ids: `pinned`, `pending`, `draft-review`, `publish`, `approval`, `review`, `unreviewed`, `decision`, `live`, `autopilot-approved`, `autopilot-attention`, `autopilot`, `my-wip`, `autopilot-draft`, `sweep`, `paused`, `snoozed`, `waiting`, `waiting-review`, `changes`, `recommend-wait`, `waiting-wip`, `waiting-draft`, `fit`; `sweep` is a board leaf that Host shows in Queued for AI > Autopilot (`FR:groups.pending.autopilot`)
  - **FR:groups.pinned** (P1): Pinned: Host MUST show each pinned PR (`FR:reactor/actions/pin`) only in this top-level group, first on the page, with no subgroup and not as Needs me, newest pin first; the row MUST carry `detail.pinned: true`, `detail.pinnedFrom` (the group it would be in), and `detail.pinnedAt`; the sweep and the queue MUST ignore the pin and process the PR by its real group
    - **FR:groups.pinned.always** (P1): Queue MUST give a pinned PR a row in Pinned even when a list rule would hide it: an excluded repo or PR, a PR that does not ask the owner, or a live snooze; the row MUST carry `detail.pinnedHidden` as `excluded`, `hidden`, or `snoozed` for the rule that would hide it, and MUST NOT change the Needs me count or the totals of the queue
    - **FR:groups.pinned.gone** (P1): Host MUST unpin a PR by itself, and write `Unpinned: PR merged or closed` to the History, only when the pinned-PR read of GitHub answers that the PR is merged or closed and the list is newer than the pin; it MUST NOT unpin on a failed read, an open PR, or an old row shape, and a PR with no answer keeps its pin
  - **FR:groups.tree.needs** (P1): Queue MUST count these leaves as Needs me: Recommend: Approve, Recommend: Request changes, Needs decision, Needs live test, and the four Needs Autopilot leaves
- **FR:groups.pending** (P1): WIP: Queue MUST place a PR here only while the owner has a queued request or a comment on it, so the group holds only work the owner queued
  - **FR:groups.pending.reactor** (P1): Host MUST put into this group each PR Reactor does or will do work on, over the group the board gave it, so a PR shows once; a PR handled and unchanged, one in cooldown, and one when Auto-sweep is off stay in their own group; a My WIP row with a WIP label and no run of Reactor and no agent session stays there with `detail.wipNote` `WIP label, no Reactor run`
  - **FR:groups.pending.sub** (P1): A row here MUST carry `detail.queued` `{sub, kind?, why?, idle?, rank?, origin?, autopilot?, approved?}`, with `sub` one of `running`, `checking`, `review`, `update`, `wait-ci`, `wip` (by action type; Autopilot is no subgroup), and one subgroup for a PR, the first in that order; the groups are by the next action, so a PR that Reactor or automation acts on next stays here; an `idle` row waits for CI, a review, or a merge, and `why` says which (`Waiting for CI`, `Waiting for review`, `Waiting for merge`), never `waiting for a change`; `rank` is the place in the processing order; a row of a decision the host raised carries `detail.decisionKind`
  - **FR:groups.pending.except** (P1): Queue MUST leave a PR with Snooze out of this group
    - Queue MUST also leave out a PR with Live test once a server runs
  - **FR:groups.pending.live** (P1): Queue MUST place a PR with Live test and no running server here, never in Needs live test
  - ~~**FR:groups.pending.threads**~~: [deprecated: FR:groups.autopilot.attention] Queue MUST place the owner's PR here while it has an open thread the owner started
  - ~~**FR:groups.pending.unreviewed**~~: [deprecated: FR:groups.review.pending] Queue MUST place another person's PR here until the AI review sets a verdict
  - **FR:groups.pending.sort** (P2): Queue MUST sort this group by action age, oldest first
- **FR:groups.review** (P1): Needs review: Queue MUST place another person's PR in one of three leaves when all of these hold:
  - It is not a draft and not paused
  - The owner has no approval on it and started no unresolved thread on it, whether or not an earlier thread of the owner is resolved
  - **FR:groups.review.approve** (P1): Recommend: Approve: the report verdict is `approve`; this is where an approval-ready PR lands, so there is no separate Needs approval group
  - **FR:groups.review.changes** (P1): Recommend: Request changes: the report has a verdict other than `approve`
  - **FR:groups.review.pending** (P1): Not reviewed: no report verdict exists yet for the head commit; Reactor queues such a PR for an AI review (`FR:reactor/sweep-driver/auto.noverdict`), so a PR stays here only while it waits for a slot, a cooldown, or a parked retry; the label was `Reviewed, no change`
  - **FR:groups.review.published** (P1): A PR whose review run ended with the verdict `publish` and has no draft review left (the review was published or deleted) MUST land in Waiting on others > Pending changes, not in Needs review; a new head commit gives it no verdict again, so it is reviewed again
  - **FR:groups.review.draft** (P1): Draft review: another person's PR where the owner has a pending (draft) review (`detail.draftReview`) MUST land here, first in Needs review, ahead of every other subgroup, and counts as Needs me; the owner's own review in progress is the meaning, and a PR leaves Recommend: Approve, Recommend: Request changes, and Not reviewed while it holds one
  - **FR:groups.review.publish** (P1): Publish draft review: a draft review that Reactor saved and did not submit (the verdict `publish` of the review run, with the draft still pending) MUST land here instead of Draft review, and counts as Needs me; it means the AI wrote it and waits for the owner to publish
  - **FR:groups.review.unknown** (P1): A verdict outside the set (`unknown`) MUST put another person's PR in Recommend: Request changes when the review left blocking comments (an open thread of the owner, a pending review comment, or a request for changes of the owner), and in Needs decision with the ask `The AI review gave no clear verdict` otherwise
  - **FR:groups.review.wait** (P1): Recommend: Wait for changes: the report verdict `wait` MUST put another person's PR in Waiting on others, with no ack from the owner
  - **FR:groups.changes.replied** (P1): A PR where the author answered the last comment of a thread the owner started MUST carry `detail.authorReplied`; Host MUST queue an AI review for it in Queued for AI > Author replied, MUST move it to Needs decision with the reason when the AI stopped trying or handled it and nobody answered, and a `escalate` verdict does the same through the report
    - Row MUST carry the review ETA while no verdict exists
  - **FR:groups.review.blocker** (P1): Row MUST carry the blocker in under 20 words
  - **FR:groups.review.eta** (P2): Row MUST carry the review ETA as `Mmm d hh:mm` only while no verdict exists
    - Queue MUST drop the ETA once a verdict exists
  - **FR:groups.review.sort** (P2): Queue MUST sort each of the three leaves by changed lines, fewest first
- ~~**FR:groups.approval**~~: [deprecated: FR:groups.review.approve] Needs approval: Queue MUST place another person's PR here when the report verdict is `approve`
  - ~~**FR:groups.approval.sort**~~: [deprecated: FR:groups.review.sort] Queue MUST sort this group by changed lines, fewest first
- **FR:groups.decision** (P1): Needs decision: Queue MUST place a PR here when the report escalates it
  - **FR:groups.decision.ack** (P1): Queue MUST also place a PR here when the owner asked to answer before a thread resolves
  - **FR:groups.decision.fields** (P1): Row MUST carry context, problem, and proposal, each under 20 words
  - **FR:groups.decision.items** (P2): Row MUST carry the items of an unposted review, each under 10 words
  - **FR:groups.decision.ai** (P1): Queue MUST NOT place a PR here when the report can decide it
- **FR:groups.live** (P1): Needs live test: Queue MUST place a PR with the label `Needs: Live test` here
  - **FR:groups.live.checklist** (P1): Queue MUST also place the owner's non-draft PR here when its description has a live validation heading with a checklist, with no label; the app never writes the label
  - **FR:groups.live.server** (P2): Row MUST carry the link of a running server when the report names one
  - **FR:groups.live.steps** (P2): Row MUST carry the test steps whole, never cut, each as markdown: a brief step, then sub-bullets for its context
  - **FR:groups.live.sort** (P2): Queue MUST sort this group by running server first, then fewest changed lines
  - **FR:groups.live.active** (P1): Queue MUST split Needs live test into two subgroups: Active server (`live-active`), for a PR whose report says its server is `starting` or `running`, and Pending (`live`), for every other PR, with the report's `serverState` (`queued`, `blocked`, or none) and `serverNote` on the row, so the server column shows none, starting, or running with its address
  - **FR:groups.live.plan** (P2): Row MUST carry `noTestPlan` when the PR body has no test plan, so the page says so, and MUST carry the steps of the plan when it has one
- **FR:groups.autopilot.repo** (P1): Queue MUST treat a repo as one that supports Autopilot when the repo has the Autopilot label (policy `queue.label.autopilot`) defined
  - Queue MUST treat a repo as one that supports Autopilot when the check failed or gave no answer
  - Queue MUST use only the configured label name, with no other name variants
- **FR:groups.autopilot** (P1): Needs Autopilot: Queue MUST place the owner's PR in one of four leaves, tried in this order, when all of these hold:
  - It lacks the Autopilot label
  - It is not paused and not in live test
  - **FR:groups.autopilot.off** (P1): Queue MUST place the owner's non-draft PR in Needs decision, not here, when its repo does not support Autopilot (`FR:groups.autopilot.repo`) and the PR lacks the label, because the owner decides and merges it, and the row MUST carry the reason `Autopilot isn't available in this repo.`
  - **FR:groups.autopilot.draft** (P1): Draft: the PR is a draft
    - **FR:groups.autopilot.draft.mine** (P1): Queue MUST place every draft PR of the owner here, with or without the Autopilot label and whether or not its repo supports Autopilot, unless a snooze, a queued action, a pause, a decision, or a forced group above places it
  - **FR:groups.autopilot.attention** (P1): Needs attention: the PR has an open thread the owner started, a failing check, or a merge conflict
    - The sweep resolves these once the PR has the Autopilot label
  - **FR:groups.autopilot-approved** (P1): Approved by others: others approved the PR, and it waits for the owner to add Autopilot as the owner's sign-off
  - **FR:groups.autopilot.review** (P1): Pending review: the PR is none of the above
  - **FR:groups.autopilot.sort** (P2): Queue MUST sort the four leaves by changed `.xe/` lines, fewest first, then by changed lines
  - ~~**FR:groups.autopilot-approved.sort**~~: [deprecated: FR:groups.autopilot.sort] Queue MUST sort this group by changed `.xe/` lines, fewest first, then by changed lines
- **FR:groups.sweep** (P1): Autopilot: Queue MUST place the owner's non-draft PR with the Autopilot label in one of two leaves when it is not paused and not in live test
  - ~~**FR:groups.sweep.active**~~: [deprecated: FR:groups.wip.mine] WIP: the PR carries the WIP label, or its report holds an open agent session
  - **FR:groups.wip.mine** (P1): My WIP: Queue MUST place the owner's PR with the WIP label or an open agent session in this top-level group, with no subgroups, between Needs live test and Needs Autopilot, Autopilot label or not
  - **FR:groups.wip.others** (P1): Waiting on others > WIP: Queue MUST place another person's PR with the WIP label here, between Pending changes and Draft, draft or not
  - **FR:groups.pending.autopilot** (P1): Queued for AI MUST show each Autopilot PR of the owner that Reactor holds no other work on, and that waits for CI, a review, or a merge, in `wait-ci` or `update` (Autopilot is no subgroup), with `idle: true` and `autopilot: true`, and the real wait as `why`
    - **FR:groups.pending.autopilot.split** (P1): Host MUST mark an Autopilot PR `approved` in `detail.queued` when its row says it is approved and shows no failing check, conflict, open thread, or requested change, and MUST use only what the board read shows (`detail.approved`, `detail.blockers`), with no extra GitHub call; the mark sets the tier of its updates in the processing order
  - **FR:groups.sweep.pending** (P1): Awaiting next sweep: any other Autopilot PR, queued for the sweep, which works a few PRs at once
  - **FR:groups.sweep.sort** (P2): Queue MUST sort both leaves by time since update, oldest first
  - ~~**FR:groups.autopilot-review**~~: [deprecated: FR:groups.sweep.active] Autopilot in progress: Queue MUST place the owner's other Autopilot PR here when it is not paused and not in live test
    - ~~**FR:groups.autopilot-review.sort**~~: [deprecated: FR:groups.sweep.sort] Queue MUST sort this group by time since update, oldest first
    - ~~**FR:groups.autopilot-review.title**~~: [deprecated: FR:groups.sweep.active] Queue MUST NOT word the title of this group as needs review
- **FR:groups.paused** (P1): Paused: Queue MUST place a PR with the label `Status: Paused` here
- **FR:groups.snoozed** (P1): Snoozed: Queue MUST place a PR here while the owner has a live snooze on it, whatever else is true of it, and MUST NOT count it as Needs me
  - **FR:groups.snoozed.until** (P1): Row MUST carry the snooze end in `detail.snoozedUntil`, ISO 8601, so the page can title the group `Snoozed until {Mmm d}`
  - **FR:groups.snoozed.expire** (P1): Queue MUST place a PR whose snooze ended in its own group again
- **FR:groups.others** (P1): Waiting on others: Queue MUST place a PR here in one of three leaves, when no group above takes it
  - **FR:groups.others.merge** (P1): Approved: another person's non-draft PR the owner approved
- **FR:groups.assignee** (P1): The assignee of a PR is whose turn it is: Queue MUST place a PR with an assignee that is not the owner in Waiting, whoever wrote it, unless the PR is paused; a PR assigned to the owner, or to no one, keeps the group its own rules give, and a PR the owner snoozed or saved an action on keeps that group
  - **FR:groups.assignee.mark** (P1): Host MUST keep a hand-off mark (key, login, time) in `adopted.json` under `~/.xe/reactor`, written with the GitHub assignee, and Queue MUST hold the PR with that person while the mark exists, even when `catalyst pr` reset the assignee, and show the person on the row; the mark ends on Assign back, when GitHub says the PR is closed or merged (a PR that is only missing from a list read keeps its mark, since a filter, a rate limit, or a partial read drops PRs; GitHub is asked at most once in ten minutes for each), or when a PR of another person is assigned to the owner and no longer to that person; Reactor MUST NOT run `catalyst pr` on a handed-off PR
- **FR:rows.assignee** (P1): Row MUST carry `assignee`, the login whose turn it is, only when that is not the owner; `assignedToMe`, when the owner is an assignee; and `handedOff`, when the owner handed the PR off and it is still with another person
- **FR:rows.adopted** (P1): Queue MUST treat a PR as the owner's own when the owner adopted it or when it is a bot PR in a repo of the owner (`queue.adoptBots`, on by default, for the bots in `queue.bots`, `dependabot[bot]` and `renovate[bot]` by default); Row MUST carry `adopted: 'bot'` for it, and Queue MUST NOT adopt the PR of a person by policy
  - **FR:rows.adopted.assign** (P2): Host MUST assign each adopted bot PR to the owner once, through the owner's own action, three at a time; a refusal of GitHub leaves the local mark in `adopted.json` under `~/.xe/reactor`
  - **FR:groups.others.review** (P1): Needs review: Queue MUST show here, before Pending changes, a PR that waits on another person's review: the owner's Autopilot PR whose state is waiting on a reviewer (`detail.waitingReview` names them), when Reactor has no work on it that starts now; a PR here MUST NOT be a PR the owner can act on, and the sweep MUST treat it as an Autopilot PR
  - **FR:groups.changes** (P1): Pending changes: Queue MUST place another person's non-draft PR here when it has an unresolved thread the owner started
  - **FR:groups.others.draft** (P1): Draft: another person's draft PR that concerns the owner
  - ~~**FR:groups.others.focus**~~: [deprecated: FR:groups.autopilot.off] Queue MUST place the owner's PR in a focus repo here, draft or not, unless a rule above places it, and never when the PR has the Autopilot label
  - ~~**FR:groups.others.off**~~: [deprecated: FR:groups.autopilot.off] Queue MUST place the owner's PR here, draft or not, when its repo does not support Autopilot, unless a rule above places it, and never when the PR has the Autopilot label
  - **FR:groups.others.mine** (P1): Queue MUST NOT place the owner's own PR in any leaf of this group but Needs review (`FR:groups.others.review`), in any repo, with or without the Autopilot label
  - **FR:groups.others.never** (P2): Queue MUST NOT place a PR here in an Autopilot group
  - **FR:groups.others.sort** (P2): Queue MUST sort each of the three leaves by changed lines, fewest first
- ~~**FR:groups.unasked**~~: [deprecated: FR:groups.others] Others' PRs: Queue MUST place a PR here that no rule above places and that the policy would otherwise drop
  - ~~**FR:groups.unasked.last**~~: [deprecated: FR:groups.others] Queue MUST list this group last, after Does not fit, with action `wait`
  - ~~**FR:groups.unasked.why**~~: [deprecated: FR:groups.others] Row MUST carry in its details the reason it sits here
  - ~~**FR:groups.unasked.exclude**~~: [deprecated: FR:mine.excluded] Queue MUST NOT place a PR here that `queue.exclude` or `queue.exclude-repos` names; exclusions win
  - ~~**FR:groups.unasked.sort**~~: [deprecated: FR:groups.others.sort] Queue MUST sort this group by repo, then number
- **FR:groups.fit** (P2): Does not fit: Queue MUST place a PR here only when the report forces this group; no rule places a PR here, so a row here is an error signal
  - ~~**FR:groups.fit.focus**~~: [deprecated: FR:groups.autopilot.off] Queue MUST place the owner's PR in a focus repo here
  - **FR:groups.fit.rare** (P2): Queue MUST place a PR here only when the report forces this group
  - **FR:groups.fit.reason** (P2): Row MUST carry in its details the reason it fits nowhere
    - Source: the report `why`, else the rule that placed it
- **FR:groups.sort.repo** (P2): Queue MUST sort Needs decision, Paused, and Does not fit by first repos, a repo that no first repo names first, then repo and PR number
- **FR:groups.approved** (P1): Queue MUST treat the owner's own PR as approved when another person approved it or GitHub reports it approved
- **FR:groups.author** (P2): Row MUST carry the author of every PR the owner did not write
- **FR:groups.holder** (P2): Queue MUST take the holder of an Autopilot PR from the repo's own PR reconcile result, for the row only; the holder places no PR
  - ~~**FR:groups.holder.fallback**~~: [deprecated: FR:groups.sweep.active] Queue MUST use the label `Needs: Attention` as the holder when no result exists

### FR:mine: See only PRs that matter to me

Project Maintainer needs to see the PRs that matter to them so that no PR is missed and no other PR costs attention.

- **FR:mine.scope** (P1): Queue MUST place each PR in at most one of four scopes
  - **FR:mine.scope.processing** (P1): Queue MUST place a PR in `processing` when it has the Autopilot label and involves the owner
    - Involves: the owner wrote the PR or is assigned to it
  - **FR:mine.scope.waiting** (P1): Queue MUST place a non-draft PR by another person in `waiting` when it concerns the owner
    - Concerns: it requests the owner, or it sits in an owner's repo
    - **FR:mine.scope.waiting.approved** (P1): Queue MUST keep a PR out of `waiting` when the owner has a current approval on it
  - **FR:mine.scope.pending** (P1): Queue MUST place a PR the owner wrote in `pending`
  - **FR:mine.scope.paused** (P1): Queue MUST place a PR the owner wrote with the paused label in `paused` instead of `pending`
  - **FR:mine.scope.exclude** (P2): Queue MUST place a PR named in the `queue.exclude` policy list in no scope
  - **FR:mine.scope.exclude.repo** (P2): Queue MUST match a `queue.exclude` entry only when it is `owner/repo#n` or a PR url
    - A bare `#n` names no repo and matches nothing
- ~~**FR:mine.focus**~~: [deprecated] Queue MUST keep a PR in a `queue.focus` repo only when the owner wrote or reviewed it
  - ~~**FR:mine.focus.sweep**~~: [deprecated] Queue MUST also keep a focus-repo PR that the sweep tracks
- ~~**FR:mine.focus.milestone**~~: [deprecated] Queue MUST also keep a focus-repo PR whose milestone the policy `queue.focus-milestones` lists for that repo, whoever wrote it
- ~~**FR:mine.ignored**~~: [deprecated: FR:policy.ignore.legacy] Queue MUST keep a PR in a `queue.ignore` repo and mark it `ignored`
- **FR:mine.excluded** (P2): Queue MUST place a PR in a `queue.exclude-repos` repo in no scope
  - **FR:mine.excluded.wildcard** (P2): Queue MUST read `*` in a `queue.exclude-repos` entry as any run of characters, so `owner/*` excludes every repo of an owner
  - **FR:mine.excluded.apply** (P1): Queue MUST export one function that removes from a built list every row, live reference, and known repo in an excluded repo or named by `queue.exclude`, so a host can apply the current policy to a saved list
    - **FR:mine.excluded.apply.counts** (P1): The function MUST also drop an excluded PR from `hiddenPrs`, and MUST set `stalled` and `hidden` from what is left, so no count holds a PR the policy excludes
- ~~**FR:mine.others**~~: [deprecated: FR:groups.others.draft] Queue MUST keep another person's draft, and another person's PR the owner approved, out of every group that asks the owner, and show them in Others' PRs
- **FR:mine.waiting** (P1): Queue MUST show another person's draft, and another person's PR the owner approved, in Waiting on others, never in a group that asks the owner
  - ~~**FR:mine.others.keep**~~: [deprecated] Queue MUST keep another person's approved PR that sits in a focus milestone
  - **FR:mine.waiting.unasked** (P1): Queue MUST keep another person's PR off the board when it does not ask the owner: it neither requests the owner nor sits in an owner's repo, and it has no Autopilot label
- **FR:mine.state** (P1): Queue MUST name the holder of each PR as `me`, `reviewer`, `ci`, `runner`, or `none`
  - **FR:mine.state.me** (P1): Queue MUST name `me` as the holder when any of these holds:
    - An agent asked the owner a question
    - The owner's sign-off thread is open
    - A workflow run waits for approval
    - The PR carries the attention label
  - **FR:mine.state.reviewer** (P1): Queue MUST name `reviewer` as the holder when another person has requested changes or been asked to review
    - A bot is not a person
  - **FR:mine.state.runner** (P1): Queue MUST name `runner` as the holder when a check has waited for a runner for over one hour
  - **FR:mine.state.ci** (P1): Queue MUST name `ci` as the holder when checks run and nothing else holds the PR
  - **FR:mine.state.none** (P1): Queue MUST name `none` as the holder when no person, check, or runner holds the PR
  - **FR:mine.state.report** (P2): Queue MUST prefer a report record for the current head over the rule result
- **FR:mine.reviewed** (P1): Queue MUST treat a PR as unreviewed when no agent review covers its current head
  - **FR:mine.reviewed.match** (P1): Queue MUST count a review as an agent review when it meets all of these:
    - The owner's login wrote it on the head commit
    - It is not dismissed
    - Its body starts with an agent prefix
  - **FR:mine.reviewed.report** (P1): Queue MUST count a report record for the head commit as an agent review

### FR:rows: Give each row what the board shows

Project Maintainer needs each row to carry the facts the board shows so that no page rereads GitHub.

- **FR:rows.fields** (P1): Row MUST carry repo, number, link, subject, group, author, and changed lines
  - **FR:rows.fields.xe** (P2): Row MUST carry the changed lines under `.xe/`
  - **FR:groups.pending.wip** (P1): A PR with the WIP label that Reactor holds, running or queued, MUST show only in Queued for AI > WIP, the label expected and not tracked; every other PR with the WIP label, fresh or stale, stays in My WIP or Waiting on others > WIP
  - **FR:rows.fields.labelkey** (P2): Row MUST carry `detail.labelKey`, the normalized, sorted labels the decision logic reads (the Autopilot, Paused, and WIP labels and any `Needs:` label), joined by `|`
  - **FR:rows.fields.draftreview** (P1): Row MUST carry `detail.draftReview` while the owner has a draft (pending) review on the PR
  - **FR:rows.fields.wip** (P2): Row MUST carry `detail.wip`, true while the PR has the WIP label, and `detail.headAt`, the time of the head commit
  - **FR:rows.fields.livetest** (P2): Row MUST carry `detail.liveTest` `{steps, summary?, done?}` for a PR with a live test: the steps as plain text, the report's context as `summary`, and `done` true only when the validation section of the PR body has checkboxes and all are checked, so the page can offer to remove the label as complete
  - **FR:rows.fields.importance** (P2): Row MUST carry `importance`: the one of `blocker`, `priority`, and `stretch` whose label the PR has, the highest when it has more than one, so the page shows one and a set of another swaps it (`FR:actions/label.importance`)
  - **FR:rows.fields.flags** (P2): Row MUST carry `flags`: each of `live`, `blocker`, `priority`, and `stretch` whose label the PR has, so the page can offer to remove it
  - **FR:rows.fields.mine** (P1): Row MUST carry `mine`, true when the signed-in user wrote the PR
  - **FR:rows.fields.applied** (P1): Row MUST carry `applied`: each of `autopilot`, `live`, `blocker`, `priority`, and `stretch` whose label the PR has, so the page can hide an applied action
  - **FR:rows.fields.age** (P2): Row MUST carry the time of the last update and the age of the WIP label
  - **FR:rows.fields.size** (P2): Row MUST carry the added lines, the deleted lines, and the count of changed files, as GitHub counts them
  - **FR:rows.fields.activity** (P1): Row MUST carry the head commit (`head`) and the count of reviews, comments, and thread comments it read (`talk`), so a reader can tell a PR that changed from one that only got a new label
- **FR:rows.blockers** (P1): Row MUST carry the blockers that the current PR data shows, never a label alone: each failing check with its name, state, and link; the count of unresolved review threads with the first author, a snippet, and a link; a merge conflict; the reviewers who asked for changes; and a missing required review
  - **FR:rows.blockers.label** (P1): Row MUST mark a PR whose Needs attention label the current data does not back, because it has no blocker of `FR:rows.blockers`
- **FR:rows.stale** (P1): Row MUST carry `stale` and `staleReason` when a `Needs:` label asks for a step that a blocker of `FR:rows.blockers` stops, such as `Needs: Review` with unresolved threads, failing checks, or a merge conflict, and MUST keep its group as the rules place it
- **FR:rows.type** (P2): Row MUST carry a type read from the title prefix
  - Types: feature, fix, song, album, AI, FR, docs, chore, CI, refactor, spec, perf, test, build, style, revert
  - **FR:rows.type.other** (P2): Row MUST carry the type `other` when the title has no known prefix
  - **FR:rows.type.focus** (P3): Row MUST read `FR #123: x` and `AI #123: x` titles as type FR or AI and feature `#123`
- **FR:rows.autopilot** (P2): Row MUST carry `autopilotAvailable`, false only when its repo does not support Autopilot (`FR:groups.autopilot.repo`)
- **FR:rows.labels** (P2): Row MUST carry `labelActions`: each of `autopilot`, `live`, `blocker`, `priority`, and `stretch` whose label the read found in the PR's repo or on the PR, and none while the repo's labels are unknown
  > - @req FR:reactor/github-connection/read.labels
- **FR:rows.draft** (P2): Row MUST carry a draft flag for the owner's own draft PR
- **FR:rows.feature** (P2): Row MUST carry the feature named in the title scope
- **FR:rows.milestone** (P2): Row MUST carry the milestone name, due date, and whether it is closed
  - **FR:rows.milestone.latest** (P2): Queue MUST mark a row `latest` when its milestone is the latest of its repo
  - Latest: the earliest-due milestone not more than 14 days past due that has open PRs; a PR with no milestone is latest when its repo has no such milestone
  - **FR:rows.milestone.latest.grace** (P2): Queue MUST treat a milestone up to 14 days past its due date as not yet past
- **FR:rows.agent** (P3): Row MUST carry the link of the session that owns the PR
  - Prefer an open session over an archived one
  - **FR:rows.agent.source** (P3): Queue MUST take the sessions of a PR from the `sessions` list of its report record, each `{url, title?, archived?}`
  - **FR:rows.agent.title** (P3): Row MUST carry the title of the session that owns the PR
  - **FR:rows.agent.found** (P3): Queue MAY take more sessions of a PR from the host, which matches each by PR number and checkout folder
  - **FR:rows.agent.source.head** (P3): Queue MUST carry the link even when the report names another head
- **FR:rows.emoji** (P3): Row MUST carry the emoji that policy `queue.emoji` sets for its repo
  - `queue.emoji` is `owner/repo=emoji;owner=emoji`; the repo entry wins over the owner entry
  - A row with no entry carries none; the page picks a fixed emoji from the repo name
- **FR:rows.tag** (P2): Row MUST carry an ask tag of one to three words
  - **FR:rows.tag.source** (P2): Queue MUST take the tag from the report, else from the tags file, else use `Decide`
  - **FR:rows.tag.file** (P3): Queue MUST read the tags file as `owner/repo#n` keys with tag values, from the policy `queue.tags-file`
- ~~**FR:rows.ignored**~~: [deprecated: FR:policy.ignore.legacy] Row MUST carry the `ignored` mark from `FR:mine.ignored`

### FR:overlay: Read what the AI found

Project Maintainer needs each PR's AI review to reach the board so that the board never asks them what an agent can decide.

- **FR:overlay.input** (P1): Report records — by `owner/repo#n`
  > - @req FR:cli-pr-report/$pr-report
- **FR:overlay.head** (P1): Queue MUST ignore a report whose head commit is not the PR's current head
  - **FR:overlay.pinned** (P2): Queue MUST keep a report that the host marks `pinned` for any head commit, and the host MAY add such reports to the file of the agents when it reads the queue
  > - @req FR:mine.state.report
- **FR:overlay.fields** (P1): Queue MUST carry these report fields on the row:
  - Verdict and why
  - Items, context, problem, proposal, and ask
  - Test steps and server
  - Holder and ETA
  - The tag of the ask
  - **FR:overlay.fields.words** (P2): Queue MUST cap each field at the word limit of the group that shows it
- **FR:overlay.group** (P2): Queue MUST honor a group the report forces
  - **FR:overlay.group.any** (P2): Queue MUST honor every group, Queued for AI, the sweep, Autopilot, and Waiting on others included
- **FR:overlay.ask** (P2): Queue MUST move an ask that exceeds the tag into the proposal when the row has no proposal
  - **FR:overlay.ask.self** (P3): Queue MUST drop an ask that holds only a link or a pointer to a thread
- **FR:overlay.eta** (P3): Queue MUST format every ETA as `Mmm d hh:mm`
- **FR:overlay.answered** (P2): Queue MUST drop the decision ask from a row whose report marks it answered

### FR:hidden: See why a PR is hidden

Project Maintainer needs to see why a PR is missing from the queue so that a missing PR is a known count, not a mystery.

- ~~**FR:hidden.live**~~: [deprecated: FR:groups.live.checklist] Queue MUST list a PR that awaits live validation apart from the ranked rows
- ~~**FR:hidden.stalled**~~: [deprecated: FR:rows.stalled] Queue MUST count a PR as stalled when no agent works on it and no agent report covers it
  - ~~**FR:hidden.stalled.list**~~: [deprecated: FR:rows.stalled] Queue MUST list the url of each stalled PR in `stalledPrs`, so `stalled` is the length of the list
- **FR:rows.stalled** (P2): Queue MUST flag a row `stalled` with the reason, so a later sweep can act on it and the page can mark it
  - A row is stalled when it is the owner's own non-draft, non-paused PR, no agent works on it, no agent report covers its head, it has been quiet for over 1 hour, and it has a failing check, a merge conflict, or a thread that waits for a reply
  - A check counts as failing only when its latest result failed; a cancelled or stale run, and a failing check named advisory, do not count
  - `stalled` counts the flagged rows
- **FR:hidden.count** (P2): Queue MUST count every PR read and kept off the list as hidden: a PR the policy excludes, and a PR that does not ask the owner (`FR:mine.waiting.unasked`)
  - **FR:hidden.why** (P2): Queue MUST list each hidden PR in `hiddenPrs` with the reason: `excluded` (a PR named in `queue.exclude` or in a `queue.exclude-repos` repo), or `others` (a PR that does not ask the owner)
    - Older saved lists may carry `draft`, `approved`, or `focus`; Queue no longer writes them
- **FR:hidden.unread** (P2): Queue MUST count apart the hidden PRs whose head read failed, in `unread`
  - Reader marks that PR when its head read fails for a reason other than a rate limit

### FR:policy: Set my own rules

Project Maintainer needs to set their own owners, minutes, repos, and agent prefixes so that the queue follows their way of working and no code names a person or org.

- **FR:policy.@config** (P1): Interface: `queue.*` keys in Genesis config, or in the file named by `--config`
- **FR:policy.defaults** (P1): Policy MUST fall back to defaults that name no org or person
  - **FR:policy.defaults.minutes** (P2): Policy MUST default minutes to autopilot 1, publish 2, approve 3, signoff 5, decide 5, validate 10
  - **FR:policy.defaults.rate** (P1): Policy MUST default the rate to 20 changed spec lines per minute, set by `queue.spec-lines-per-minute`
  - **FR:policy.defaults.prefixes** (P2): Policy MUST default the agent prefixes to `🤖 [AI]` and `⚛️ [Catalyst]`
- **FR:policy.minutes** (P1): Policy MUST set owner minutes to the action minutes plus changed spec lines divided by the rate, rounded down
  - **FR:policy.minutes.lines** (P1): Policy MUST count the added and deleted lines of files under `.xe/`, files named `spec.md`, and markdown files under `docs/`
- **FR:policy.projects** (P2): Policy MUST group repos into named, ordered collections
  - **FR:policy.projects.order** (P2): Queue MUST list the collection names in policy order in `collections`, then the owners that no collection names
  - **FR:policy.projects.default** (P2): Policy MUST use the repo owner as the collection of a repo that no collection names
  - **FR:policy.projects.specific** (P2): Policy MUST prefer a collection that names the repo itself over an earlier collection that names only its owner
  - **FR:policy.projects.wildcard** (P2): Policy MUST let a collection entry use `*` for any run of characters, matched without case against `owner/repo` for an entry with a slash and against the owner for an entry without one
  - **FR:policy.projects.legacy** (P2): Policy MUST read an old `queue.projects` as `queue.collections` when `queue.collections` is not set
- **FR:policy.order** (P3): Policy MUST sort ties by the repos in `queue.first-repos`, in that order
  - **FR:policy.first-repos** (P3): Policy MUST take the first repos from `queue.first-repos`
- **FR:policy.owners** (P2): Policy MUST read every repo that is not archived, for each owner in `queue.owners`
  - **FR:policy.owners.new** (P3): Policy MUST include a repo created after the last read
  - **FR:policy.owners.wildcard** (P2): Policy MUST resolve an `queue.owners` entry that has `*` against the known repos and owners, because GitHub search takes no wildcard owner; an entry that matches nothing known reads nothing
- ~~**FR:policy.focus**~~: [deprecated] Policy MUST take the repos for `FR:mine.focus` from `queue.focus`; Policy now ignores `queue.focus`
- ~~**FR:policy.focus-milestones**~~: [deprecated] Policy MUST take the milestones for `FR:mine.focus.milestone` from `queue.focus-milestones`; Policy now ignores `queue.focus-milestones`
- **FR:policy.focus.ignore** (P1): Policy MUST ignore old `queue.focus` and `queue.focus-milestones` entries, so they change no group, count, hidden PR, or Autopilot availability
- ~~**FR:policy.ignore**~~: [deprecated: FR:policy.ignore.legacy] Policy MUST take the repos for `FR:mine.ignored` from `queue.ignore`
- **FR:policy.ignore.legacy** (P2): Policy MUST read an old `queue.ignore` entry as an exclusion: a repo entry as in `queue.exclude-repos`, and an `owner/repo#n` entry as in `queue.exclude`; Policy MUST NOT mark a row ignored, and MUST NOT write `queue.ignore`
- ~~**FR:policy.show-others**~~: [deprecated: FR:mine.waiting.unasked] Policy MUST take from `queue.show-others` whether the Others' PRs group shows; Policy now ignores `queue.show-others`, and the Others' PRs group no longer exists
- **FR:policy.exclude-repos** (P2): Policy MUST take the repos for `FR:mine.excluded` from `queue.exclude-repos`
- **FR:policy.emoji** (P3): Policy MUST take the repo emoji for `FR:rows.emoji` from `queue.emoji`
- **FR:policy.names** (P3): Policy MUST take the display name of a repo from `queue.names`, as `owner/repo=name` entries, and list them in `names`
- **FR:policy.repos** (P3): Policy MUST list the known repos from `queue.emoji` and `queue.owners`, less the repos in `queue.exclude-repos`, in `repos` with their collection

## Data Model

- **FR:$queue-list** (P1): **`QueueList`** — The contract every reader prints as is.
  - `v` (number) — Schema version, `1`
  - `at` (string) — Read time, ISO 8601
  - `user` (string) — Owner login
  - `rows` (@req FR:$queue-row) — Ordered rows
  - `collections` (string[], optional) — Collection names in policy order
  - `names` (object, optional) — Display name by `owner/repo`; omitted when none
  - `repos` (object[], optional) — Known repos as `{ repo, collection }`, rows or not; omitted when none
  - `stalled` (number) — Rows flagged `stalled`
  - `hidden` (number) — PRs read and kept off the list (`FR:hidden.count`)
  - `hiddenPrs` (object[], optional) — Hidden PRs as `{ url, why }`, `why` from `FR:hidden.why`; omitted when none
  - `unread` (number, optional) — Hidden PRs whose head read failed; omitted when none
  - `limitedUntil` (string, optional) — Reset time of a GitHub rate limit, ISO 8601, set by a host while it holds
- **FR:$queue-row** (P1): **`QueueRow`** — One PR the owner must act on.
  - `url` (string) — PR link
  - `repo` (string) — `owner/name`
  - `number` (number) — PR number
  - `title` (string) — PR title
  - `action` (string) — The one next step, from `FR:list.action.set`
  - `reason` (string) — Rendered ask
  - `minutes` (number) — Owner minutes
  - `collection` (string) — Policy collection, else the repo owner
  - `group` (string, optional) — Board group from `FR:groups.first`
  - `detail` (object, optional) — Report fields, author, type, feature, milestone, lines, times, and marks from `FR:rows.fields` and `FR:overlay.fields`, and `blockers` from `FR:rows.blockers`: `checks` (`{ name, state, url? }[]`), `threads` (`{ count, author?, snippet?, url? }`), `conflict`, `changes` (string[]), `review`, and `stale`
- **FR:$queue-facts** (P1): **`QueueFacts`** — Normalized GitHub state of one open PR.
  - `url`, `repo`, `number`, `title`, `author`, `draft`, `body` — Identity, kind, and description
  - `createdAt`, `updatedAt`, `headAt` (string, `headAt` optional) — ISO 8601 times of creation, last update, and head commit
  - `mergeable` (string) — GitHub merge state, such as `CONFLICTING`
  - `headOid` (string) — Head commit the reviews are checked against
  - `labels`, `assignees`, `requested` (string[]) — Labels, assignees, and requested reviewers
  - `reviews` (`{ author, state, body?, commitOid? }[]`) — Reviews, each with the commit it covers
  - `checks` (`{ name, state, startedAt?, required?, url? }[]`) — CI check results, where state is `pass`, `fail`, `pending`, `action`, or `skip`, with the link of the run
  - `reviewDecision` (string, optional) — GitHub review decision, such as `REVIEW_REQUIRED`
  - `threads`, `comments`, `files`, `pendingReview` (optional) — Fetched only for kept PRs
  - `milestone` (`{ name, dueOn?, closed? }`, optional) — The PR's milestone; `closed` is set when GitHub reports it closed
- **FR:$pr-action** (P1): **`PrAction`** — What the owner saved on one PR.
  - `key` (string) — `owner/repo#n`
  - `kind` (string) — `snooze`, or the kind of a queued request
  - `at` (string) — Set time, ISO 8601
  - `until` (string, optional) — Snooze end, ISO 8601
  - `error` (string, optional) — Why the last step failed
- **FR:$pr-comment** (P1): **`PrComment`** — The owner's note on one PR.
  - `key` (string) — `owner/repo#n`
  - `text` (string) — The instruction
  - `at` (string) — Save time, ISO 8601

## Architecture Constraints

None

## External Dependencies

- Genesis config-settings
