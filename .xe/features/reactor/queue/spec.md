---
id: reactor/queue
title: Reactor Queue
description: Library that sorts the owner's open pull requests into attention groups, in one order, one next step each.
dependencies: []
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
- ~~**FR:list.order**~~: [deprecated: FR:list.rank] Queue MUST order rows by group, in the order of `FR:groups.first`, then by each group's own sort key
  > - @req FR:policy.minutes
  - ~~**FR:list.order.tie**~~: [deprecated: FR:list.rank.age] Queue MUST break equal keys by owner minutes, then collection order, then first repos, then oldest PR
  - ~~**FR:list.order.unknown**~~: [deprecated: FR:list.rank.time] Queue MUST sort a PR with unknown spec lines after PRs with the same key
- **FR:list.rank** (P1): Queue MUST order rows by group, in the order of `FR:groups.first`, then by priority score inside each group, the higher score first
  - **FR:list.rank.parts** (P1): Queue MUST compare the parts of a score one after another, in the order milestone, importance, own readiness, other readiness, time, and age, and MUST use a part only when all earlier parts are equal
  - **FR:list.rank.milestone** (P1): Queue MUST rank milestones by earliest due date and then by version name, then no milestone
  - **FR:list.rank.importance** (P1): Queue MUST rank a release blocker, then a release priority, then a release stretch, then no importance label
  - **FR:list.rank.readiness** (P1): Queue MUST score own readiness and other readiness each as 99 minus the percent of its gates that are unmet, from 0 to 99
  - **FR:list.rank.gates** (P1): Queue MUST put each gate on one side: own holds merge conflict, failing check, draft, unresolved thread, and requested change; other holds running check, required approval, and unmet dependency
  - **FR:list.rank.facts** (P1): Queue MUST decide each gate from GitHub facts alone, never from an AI answer
  - **FR:list.rank.time** (P1): Queue MUST rank fewer owner minutes for the next action higher
  - **FR:list.rank.age** (P2): Queue MUST rank the older PR higher
  - **FR:list.rank.inherit** (P1): Queue MUST give a PR that others wait on, directly or through other PRs and across repos, the highest score of itself and of each PR it blocks
  - **FR:list.rank.inherit.above** (P1): Queue MUST order each blocker before every PR it blocks
  - **FR:list.rank.inherit.cycle** (P1): Queue MUST finish the order, with no error, when PRs wait on each other in a cycle
  - **FR:list.rank.row** (P1): Row MUST carry `detail.rank`, its place in score order with 1 first, and `detail.rankWhy`, a few words that say why it ranks there
- **FR:list.reason** (P1): Queue MUST give each row a reason of fewer than 10 words
  - **FR:list.reason.once** (P1): Queue MUST render each reason once for every reader
  - **FR:list.reason.words** (P2): Queue MUST omit the words hold, escalate, and blocked from a reason
  - **FR:list.reason.approve-again** (P1): A PR to approve that the owner approved at an older commit MUST say that new commits came after the approval
- **FR:list.json** (P1): Command MUST print the queue as JSON when `--json` is set
- **FR:list.md** (P2): Command MUST print markdown when `--md` is set
  - **FR:list.md.table** (P2): Markdown MUST show one table of rank, linked PR, action, reason, and minutes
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
  - Needs live test, by label only (`FR:groups.live.label`)
  - The remaining groups, by who wrote the PR
- **FR:groups.tree** (P1): Queue MUST place every PR in one leaf group, and MUST define each leaf under one parent or alone, in this order, and this list is the only statement of the approved groups; no group, sub-group, or title outside it exists, and a change to it needs the owner's approval:
  - Pinned
  - Queued for AI: Running now, Reviews, Updates, Refreshing PR status, WIP
  - Needs review: Draft review, Publish draft review, Recommend: Approve, Recommend: Request changes, Waiting for AI review
  - Needs decision: Questions, Approvals, Suggested tasks, AI needs help
  - Needs live test: Active server, Waiting for a server
  - Your work in progress
  - Needs Autopilot: Approved by others, Needs attention, Waiting for reviewers, Draft
  - On hold: Paused by label (`paused`), Snoozed
  - Waiting on others: Approved, Needs review, Waiting for the author, Recommend: Wait for changes, WIP, Draft
  - Does not fit a group
  - **FR:groups.tree.id** (P2): Row MUST carry the leaf id in `group`, and MUST NOT carry a parent, since the tree fixes the parent of each leaf
    - Leaf ids: `pinned`, `pending`, `draft-review`, `publish`, `approval`, `review`, `unreviewed`, `decision`, `live-active`, `live`, `my-wip`, `autopilot-approved`, `autopilot-attention`, `autopilot`, `autopilot-draft`, `paused`, `snoozed`, `waiting`, `waiting-review`, `changes`, `recommend-wait`, `waiting-wip`, `waiting-draft`, `fit`; the sub-groups of Queued for AI and Needs decision are `detail.queued.sub` and the kind of the decision, not leaf ids
  - **FR:groups.claims** (P1): Each group MUST hold only PRs whose facts match its label, and the next action of a PR picks its group. `waiting` (Approved) holds only PRs of another person that the owner approved, never a PR the owner wrote. `waiting-review` (Waiting on others > Needs review) holds an Autopilot PR that waits on a named reviewer. An Autopilot PR that waits on a running check, another PR, or a parked run is Queued for AI > Refreshing PR status, with the gate on the row (`detail.gate`), because Reactor reads it again when the gate clears; a parked run that cannot clear is Needs decision. A check that waits over one hour is sweep work, not a wait. An Autopilot PR with an open thread, a failing check, a conflict, or the Needs: Attention label is Queued for AI > Updates. Host MUST read the merge state of GitHub with each poll: an approved Autopilot PR that is CLEAN or UNSTABLE (non-required checks only) is Queued for AI > Updates with the mark `merge` and no wait on a running check, and a DIRTY, BEHIND, or BLOCKED PR is work for the agent unless a named gate holds it.
  - **FR:groups.pinned** (P1): Pinned: Host MUST show each PR the owner pinned only in this top-level group, newest pin first; the board shows the group only while the `Pinned` nav item is selected (see `FR:reactor/board-page/filter.pinned`)
  - The row carries `detail.pinned`, `detail.pinnedFrom` (the group it would be in), and `detail.pinnedAt`
  - The sweep and the queue process a pinned PR by its real group
    - **FR:groups.pinned.always** (P1): Queue MUST give a pinned PR a row in Pinned even when a list rule would hide it, without a change to the Needs me count or the totals; the row carries `detail.pinnedHidden` as `excluded`, `hidden`, or `snoozed`
    - **FR:groups.pinned.gone** (P1): Host MUST unpin a PR, and write `Unpinned: PR merged or closed` to the History, only when a newer read of GitHub answers that the PR is merged or closed
  - **FR:groups.tree.legacy** (P2): Queue MUST read the ids that an older host saved and that the tree no longer holds as their leaf (`waiting-other` as Waiting for the author, `waiting-gate` as Queued for AI, the `merge` sub-group as Updates), and MUST NOT write them; a PR that another person holds MUST land in the Waiting on others leaf its facts pick, else Waiting for the author, with the assignee on the row; an Autopilot PR that waits on a running check MUST land in Queued for AI > Refreshing PR status with the gate on the row; a PR ready to merge MUST land in Updates, marked as a merge
  - **FR:groups.tree.needs** (P1): Queue MUST count these leaves as Needs me: Recommend: Approve, Recommend: Request changes, Needs decision, Needs live test, and the four Needs Autopilot leaves
- **FR:groups.pending** (P1): Queued for AI: Queue MUST place a PR here only while the owner has a queued request or a comment on it
  - **FR:groups.pending.reactor** (P1): Host MUST put into this group each PR that Reactor does or will do work on, over the group the board gave it, so a PR shows once
    - **FR:groups.pending.idle** (P0): Host MUST NOT leave in this group a row with no queued or running work and no request or comment of the owner: a draft review of the owner puts it in Needs review > Draft review, a running check, a reviewer, another agent, or a wait of Reactor in Waiting on others > Needs review, and any other PR in Needs decision; the row MUST say the cause in plain words, and `detail.doNext` MUST NOT say that Reactor handles it
  - A PR that is handled and unchanged, in cooldown, or held while Auto-sweep is off stays in its own group
  - A `Your work in progress` row with a WIP label, no Reactor run, and no agent session stays there with `detail.wipNote` `WIP label, no Reactor run`
  - **FR:groups.pending.sub** (P1): A row here MUST carry `detail.queued` with one `sub` of `running` (Running now), `review` (Reviews), `update` (Updates, which holds every AI action that changes or answers a PR, a rebase, a reply, and a merge), `checking` (Refreshing PR status, no AI), or `wip` (WIP), the first that fits by next action (Autopilot and Merge are no subgroup, only a mark on the row)
  - The other `detail.queued` fields are `kind`, `why`, `idle`, `rank` (place in the processing order), `origin`, `autopilot`, and `approved`; a decision the host raised carries `detail.decisionKind`
  - **FR:groups.pending.except** (P1): Queue MUST leave a PR with Snooze out of this group
    - Queue MUST also leave out a PR with Live test once a server runs
  - **FR:groups.pending.live** (P1): Queue MUST place a PR with Live test and no running server here, never in Needs live test
  - ~~**FR:groups.pending.sort**~~: [deprecated: FR:list.rank] Queue MUST sort this group by action age, oldest first
- **FR:groups.review** (P1): Needs review: Queue MUST place another person's PR in one of three leaves when all of these hold:
  - It is not a draft and not paused
  - The owner has no approval on it and started no unresolved thread on it, whether or not an earlier thread of the owner is resolved
  - **FR:groups.review.approve** (P1): Recommend: Approve: the report verdict is `approve`; this is where an approval-ready PR lands, so there is no separate Needs approval group
  - **FR:groups.review.changes** (P1): Recommend: Request changes: the report has a verdict other than `approve`
  - **FR:groups.review.pending** (P1): Waiting for AI review: Queue MUST place another person's PR here while no report verdict exists for the head commit, and Host MUST queue an AI review for it
  - **FR:groups.review.published** (P1): Queue MUST place a PR whose review run ended with the verdict `publish`, with no draft review left, in Waiting on others > Waiting for the author, and a new head commit MUST give it no verdict again
  - **FR:groups.review.draft** (P1): Draft review: Queue MUST place another person's PR here, first in Needs review and counted as Needs me, while the owner holds a pending (draft) review on it (`detail.draftReview`)
  - **FR:groups.review.publish** (P1): Publish draft review: Queue MUST place a PR here, counted as Needs me, when Reactor saved a draft review (the verdict `publish`) and the owner has not submitted it
  - **FR:groups.review.unknown** (P1): A verdict outside the set (`unknown`) MUST put another person's PR in Recommend: Request changes when the review left blocking comments (an open thread of the owner or a request for changes of the owner), and in Needs decision with the ask `The AI review gave no clear verdict` otherwise
  - **FR:groups.review.wait** (P1): Recommend: Wait for changes: the report verdict `wait` MUST put another person's PR in Waiting on others, with no ack from the owner
  - **FR:groups.changes.replied** (P1): A PR where the author answered the last comment of a thread the owner started MUST carry `detail.authorReplied`, and Host MUST queue an AI review for it in Queued for AI > Review
  - Queue MUST move it to Needs decision with the reason when the AI stopped trying or handled it and nobody answered
  - A verdict of `escalate` does the same through the report
    - Row MUST carry the review ETA while no verdict exists
  - **FR:groups.review.blocker** (P1): Row MUST carry the blocker in under 20 words
  - **FR:groups.review.eta** (P2): Row MUST carry the review ETA as `Mmm d hh:mm` only while no verdict exists
    - Queue MUST drop the ETA once a verdict exists
  - ~~**FR:groups.review.sort**~~: [deprecated: FR:list.rank] Queue MUST sort each of the three leaves by changed lines, fewest first
- **FR:groups.decision** (P1): Needs decision: Queue MUST place a PR here when the report escalates it
  - ~~**FR:groups.decision.ack**~~: [deprecated: FR:reactor/decisions/card.shape] Queue MUST also place a PR here when the owner asked to answer before a thread resolves
  - **FR:groups.decision.fields** (P1): Row MUST carry context, problem, and proposal, each under 20 words
  - **FR:groups.decision.items** (P2): Row MUST carry the items of an unposted review, each under 10 words
  - **FR:groups.decision.ai** (P1): Queue MUST NOT place a PR here when the report can decide it
- **FR:groups.live** (P1): Needs live test: Queue MUST place a PR with the label `Needs: Live test` here
  - **FR:groups.live.label** (P0): A PR MUST need a live test only when it carries the live test label. No heading, list, or report MUST put a PR in this group, offer its live test, or hold its merge
  - ~~**FR:groups.live.checklist**~~: [deprecated: FR:groups.live.label] Queue MUST also place the owner's non-draft PR here when its description has a live validation heading with a checklist, with no label; the app never writes the label
  - **FR:groups.live.server** (P2): Row MUST carry the link of a running server when the report names one
  - **FR:groups.live.steps** (P2): Row MUST carry the test steps whole, never cut, each as markdown: a brief step, then sub-bullets for its context
  - ~~**FR:groups.live.sort**~~: [deprecated: FR:list.rank] Queue MUST sort this group by running server first, then fewest changed lines
  - **FR:groups.live.active** (P1): Queue MUST split Needs live test into Active server (`live-active`), for a PR whose report says its server is `starting` or `running`, and Pending (`live`), for every other PR; the row carries the report's `serverState` and `serverNote`
  - **FR:groups.live.plan** (P2): Row MUST carry `noTestPlan` when the PR body has no test plan, and the steps of the plan when it has one
- **FR:groups.autopilot.repo** (P1): Queue MUST treat a repo as one that supports Autopilot when the repo has the Autopilot label (policy `queue.label.autopilot`) defined
  - Queue MUST treat a repo as one that supports Autopilot when the check failed or gave no answer
  - Queue MUST use only the configured label name, with no other name variants
- **FR:groups.autopilot** (P1): Needs Autopilot: Queue MUST place the owner's PR in one of four leaves, tried in this order, when all of these hold:
  - It lacks the Autopilot label
  - It is not paused and not in live test
  - **FR:groups.autopilot.off** (P1): When the repo of the owner's non-draft PR does not support Autopilot (`FR:groups.autopilot.repo`) and the PR lacks the label, Queue MUST place a PR with a conflict, failing check, or open thread in Queued for AI, a clean unapproved PR in Waiting on review, and only an approved clean PR in Needs decision; the row carries the reason `Autopilot isn't available in this repo.`
  - **FR:groups.autopilot.draft** (P1): Draft: the PR is a draft
    - **FR:groups.autopilot.draft.mine** (P1): Queue MUST place every draft PR of the owner here, with or without the Autopilot label and whether or not its repo supports Autopilot, unless a snooze, a queued action, a pause, a decision, or a forced group above places it
  - **FR:groups.autopilot.attention** (P1): Needs attention: the PR has an open thread the owner started, a failing check, or a merge conflict
    - The sweep resolves these once the PR has the Autopilot label
  - **FR:groups.autopilot-approved** (P1): Approved by others: others approved the PR, and it waits for the owner to add Autopilot as the owner's sign-off
  - **FR:groups.autopilot.review** (P1): Pending review: the PR is none of the above
  - ~~**FR:groups.autopilot.sort**~~: [deprecated: FR:list.rank] Queue MUST sort the four leaves by changed `.xe/` lines, fewest first, then by changed lines
- **FR:groups.sweep** (P1): Queue MUST NOT have an Autopilot group or an idle leaf: an open Autopilot PR of the owner (not draft, paused, WIP, or in live test) has exactly one state, and `need.ts` MUST return one of four, never idle:
  1. Work or due: Queued for AI (`pending`), queued or running, with the reason on the row; the one-hour cooldown shows as `next sweep in N min`
  2. A named gate outside Reactor: a running check, a required reviewer, the author, a merge queue, or a registry park; it shows in Waiting on others > Needs review (`waiting-review`), with the gate on the row, and never in Queued for AI
  3. A run ended, nothing changed, and no gate: a bug state, so the PR goes to Needs decision with the cause (`FR:reactor/sweep-driver/auto.idle.cause`)
  4. Merge-ready: Queued for AI > Updates (`sub: update`, mark `merge`), with `approved` set (`FR:groups.pending.autopilot.split`), until the sweep merges it; a merge that fails or changes nothing goes to Needs decision
  - Queue MUST mark the row `detail.autopilot`; the id `sweep` remains only to read a list an older host saved, and no host writes it or shows it as a group
  - **FR:groups.wip.mine** (P1): Your work in progress: Queue MUST place the owner's PR with the WIP label in this top-level group (an open agent session alone never does). While a run of Reactor holds the PR, running or queued or claimed by the sweep, the label never counts as the owner's: the PR is in Queued for AI. A label that a run added and left on is the run's marker: for 10 minutes after the run ends the PR is not in My WIP, and the host removes the label; after that the label counts as the owner's. Agents run under the sign-in of the owner, so only the run record tells the two apart, with no subgroups, between Needs live test and Needs Autopilot, Autopilot label or not
  - **FR:groups.wip.others** (P1): Waiting on others > WIP: Queue MUST place another person's PR with the WIP label here, between Waiting for the author and Draft, draft or not
  - **FR:groups.pending.autopilot** (P1): An Autopilot PR of the owner that waits for CI or a review and has no Reactor work MUST show in Waiting on others > Needs review, and one whose run is parked MUST go to Needs decision; one with a merge conflict, open threads, a failing check, or a `Needs:` label has work, so it shows in `update`
    - **FR:groups.pending.autopilot.split** (P1): Host MUST mark an Autopilot PR `approved` in `detail.queued` when the board read shows it approved with no failing check, conflict, open thread, or requested change, with no extra GitHub call
- **FR:groups.paused** (P1): Paused by label, a leaf of the top-level parent `On hold` (id `grp-paused`) beside Snoozed, in that order; the parent MUST show the sum of its leaves and collapse like every other parent: Queue MUST place a PR with the label `Status: Paused` here
- **FR:groups.snoozed** (P1): Snoozed: Queue MUST place a PR here while the owner has a live snooze on it, whatever else is true of it, and MUST NOT count it as Needs me
  - **FR:groups.snoozed.until** (P1): Row MUST carry the snooze end in `detail.snoozedUntil`, ISO 8601
  - **FR:groups.snoozed.expire** (P1): Queue MUST place a PR whose snooze ended in its own group again
- **FR:groups.others** (P1): Waiting on others: Queue MUST place a PR here in one of three leaves, when no group above takes it
  - **FR:groups.others.merge** (P1): Approved: another person's non-draft PR the owner approved
- ~~**FR:groups.assignee**~~: [deprecated: FR:groups.handoff] The GitHub assignee of a PR is whose turn it is: Queue MUST place a PR with an assignee other than the owner in Waiting on others, whoever wrote it, in the leaf its other facts pick (Approved, Needs review, Waiting for the author, Recommend: Wait for changes, WIP, or Draft) and in Waiting for the author when none applies, with the assignee on the row, unless the PR is paused
- **FR:groups.handoff** (P1): A GitHub assignee asks for attention and is no owner: Queue MUST NOT move, skip, or hold a PR for it. Only a hand-off of the owner (`FR:groups.assignee.mark`) MUST place a PR in Waiting on others, in the leaf its other facts pick (Approved, Needs review, Waiting for the author, Recommend: Wait for changes, WIP, or Draft) and in Waiting for the author when none applies, unless the PR is paused
  - ~~**FR:groups.assignee.review**~~: [deprecated: FR:groups.handoff.review] A held PR with a review asked, no request for changes, and no open thread MUST show in Needs review, never in Waiting for the author
  - **FR:groups.handoff.review** (P0): A handed-off PR with a review asked, no request for changes, and no open thread MUST show in Needs review, never in Waiting for the author
  - An assigned PR keeps the group its own rules give
  - A PR the owner snoozed or saved an action on keeps that group
  - The row shows an assignee as an assignee only: it gives no turn, wait, group, priority, or ownership
  - **FR:groups.assignee.mark** (P1): Host MUST keep a local hand-off mark (key, login, time) in `adopted.json` under `~/.xe/reactor`, written with the GitHub assignee, and Queue MUST hold the PR with that person while the mark exists
  - The mark ends only on Assign back, or when GitHub says the PR is closed or merged
  - A PR missing from a list read keeps its mark, and GitHub is asked at most once in ten minutes per PR
  - Reactor MUST NOT run `catalyst pr` on a handed-off PR
- **FR:rows.assignee** (P1): Row MUST carry `assignee`, the login that is assigned or handed the PR, only when that is not the owner; `assignedToMe`, when the owner is an assignee; and `handedOff`, when the owner handed the PR off and it is still with another person
- **FR:rows.adopted** (P1): Queue MUST treat a PR as the owner's own when the owner adopted it or when it is a bot PR in a repo of the owner (`queue.adoptBots`, off by default, for the bots in `queue.bots`, `dependabot[bot]` and `renovate[bot]` by default); Row MUST carry `adopted: 'bot'` for it, and Queue MUST NOT adopt the PR of a person by policy
- **FR:rows.bot** (P1): Row MUST mark a PR that a bot wrote, and mark it taken over when the owner adopted it and it has Autopilot
  - **FR:rows.bot.approve-again** (P1): Row MUST ask the owner to approve again, and rank it as an approval, when a push came after their approval of a taken-over bot PR
  - **FR:rows.adopted.fork** (P1): Queue MUST NOT adopt a bot PR whose branch is in a fork by policy, since Reactor cannot push to it
  - **FR:rows.adopted.assign** (P2): Host MUST assign each adopted bot PR to the owner once, through the owner's own action, three at a time; a refusal of GitHub leaves the local mark in `adopted.json` under `~/.xe/reactor`
  - **FR:groups.others.review** (P1): Needs review: Queue MUST show here, before Waiting for the author, a PR that waits on another person's review: the owner's Autopilot PR whose state is waiting on a reviewer (`detail.waitingReview` names them), when Reactor has no work on it that starts now; a PR here MUST NOT be a PR the owner can act on, and the sweep MUST treat it as an Autopilot PR
  - **FR:groups.changes** (P1): Waiting for the author: Queue MUST place another person's non-draft PR here when it has an unresolved thread the owner started
  - **FR:groups.others.draft** (P1): Draft: another person's draft PR that concerns the owner
  - **FR:groups.others.mine** (P1): Queue MUST NOT place the owner's own PR in any leaf of this group but Needs review (`FR:groups.others.review`), in any repo, with or without the Autopilot label
  - **FR:groups.others.never** (P2): Queue MUST NOT place a PR here in an Autopilot group
  - ~~**FR:groups.others.sort**~~: [deprecated: FR:list.rank] Queue MUST sort each of the three leaves by changed lines, fewest first
- **FR:groups.fit** (P2): Does not fit: Queue MUST place a PR here only when the report forces this group
  - **FR:groups.fit.rare** (P2): Queue MUST place a PR here only when the report forces this group
  - **FR:groups.fit.reason** (P2): Row MUST carry in its details the reason it fits nowhere
    - Source: the report `why`, else the rule that placed it
- ~~**FR:groups.sort.repo**~~: [deprecated: FR:list.rank] Queue MUST sort Needs decision, Paused, and Does not fit by first repos, a repo that no first repo names first, then repo and PR number
- **FR:groups.approved** (P1): Queue MUST treat the owner's own PR as approved when another person approved it or GitHub reports it approved
- **FR:groups.author** (P2): Row MUST carry the author of every PR the owner did not write
- **FR:groups.holder** (P2): Queue MUST take the holder of an Autopilot PR from the repo's own PR reconcile result, for the row only; the holder places no PR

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
- **FR:mine.excluded** (P2): Queue MUST place a PR in a `queue.exclude-repos` repo in no scope
  - **FR:mine.excluded.wildcard** (P2): Queue MUST read `*` in a `queue.exclude-repos` entry as any run of characters, so `owner/*` excludes every repo of an owner
  - **FR:mine.excluded.apply** (P1): Queue MUST export one function that removes from a built list every row, live reference, and known repo in an excluded repo or named by `queue.exclude`, so a host can apply the current policy to a saved list
    - **FR:mine.excluded.apply.counts** (P1): The function MUST drop an excluded PR from `hiddenPrs` and set `stalled` and `hidden` from what is left
- **FR:mine.waiting** (P1): Queue MUST show another person's draft, and another person's PR the owner approved, in Waiting on others, never in a group that asks the owner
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
  - **FR:groups.pending.wip** (P1): A PR with the WIP label that Reactor holds, running or queued, MUST show only in Queued for AI > WIP; every other PR with the WIP label stays in Your work in progress or Waiting on others > WIP
  - **FR:rows.fields.labelkey** (P2): Row MUST carry `detail.labelKey`, the normalized, sorted labels the decision logic reads (the Autopilot, Paused, and WIP labels and any `Needs:` label), joined by `|`
  - **FR:rows.fields.draftreview** (P1): Row MUST carry `detail.draftReview` while the owner has a draft (pending) review on the PR
  - **FR:rows.fields.wip** (P2): Row MUST carry `detail.wip`, true while the PR has the WIP label, and `detail.headAt`, the time of the head commit
  - **FR:rows.fields.livetest** (P2): Row MUST carry `detail.liveTest` `{steps, summary?, done?}` for a PR with a live test, with `done` true only when the validation section of the PR body has checkboxes and all are checked
  - **FR:rows.fields.importance** (P2): Row MUST carry `importance`: the highest of `blocker`, `priority`, and `stretch` whose label the PR has
  - **FR:rows.fields.flags** (P2): Row MUST carry `flags`: each of `live`, `blocker`, `priority`, and `stretch` whose label the PR has
  - **FR:rows.fields.mine** (P1): Row MUST carry `mine`, true when the signed-in user wrote the PR
  - **FR:valid.actions** (P1): Row detail MUST carry `validActions`, the actions that apply to the PR: never approve or request changes on a PR the signed-in user wrote, autopilot also on a draft and never on a PR that has it, and snooze always
  - **FR:valid.author** (P0): `validActions` and `doNext` MUST offer approve and request changes only on the PR of someone else, and Autopilot only on the PR of the owner, never both on one PR; review fits both; the groups of review MUST hold only the PRs of others, and the groups of Autopilot only the PRs of the owner
  - **FR:valid.bot** (P1): `validActions` MUST offer `approve-merge` and `approve` on a bot PR, and never `autopilot` or `loop-autopilot` there
  - **FR:valid.loop** (P1): `validActions` MUST list `loop` on a PR the owner authored, and `loop-autopilot` there only while Autopilot is not on; neither on the PR of someone else
  - **FR:valid.actions.run-now** (P2): Queue MUST offer `run-now` on a PR that waits in the queue for the AI, in the review or update sub-group, and on no other
  - **FR:rows.doNext** (P1): Row detail MUST carry `doNext`, one plain phrase of what to do next that is never empty and never says there is no recommendation, such as "Review it, then approve or request changes"
    - **FR:rows.doNext.question** (P0): For a row with a question, `doNext` MUST be that question in its own words; no row may tell the owner to answer a question it does not show
    - **FR:rows.doNext.wait** (P1): A row with no question and no phrase of its group MUST say what it waits on, such as a failed check, never `Open it and decide`
    - **FR:rows.doNext.fix** (P1): For a row with a fix button and no question, `doNext` MUST be the ask of the row
  - **FR:rows.estimate** (P1): The minutes of a card in Focus MUST be whole minutes, at least one, with one more minute for two open threads and for each 25 files, and the time left MUST be the sum of those minutes
  - **FR:rows.review** (P1): Row detail of a PR that waits for review MUST carry `brief` (from the AI report that exists), `concerns` (all of them, ranked, with `concernsTotal`), `size`, and `preparing` while no brief exists; code writes no prose for them
  - **FR:rows.blockers.unsubmitted** (P1): A comment of a review not yet submitted MUST NOT count toward a thread, a blocker, or a group
  - **FR:rows.blockers.answered** (P1): A thread that someone else started and whose last comment is by the owner side MUST NOT count as a blocker; a thread that only the owner side wrote (such as an AI review posted as the owner) stays open until it is resolved; a thread the push outdated but nobody resolved still blocks the merge, so it counts as open and the row carries how many are outdated; the group, the reason, the details, and the sweep need MUST read the open threads from one function (`openThreadsOf`)
  - **FR:rows.blockers.marker** (P1): The host MUST read who wrote a comment and its kind with one parser: line 1 `<!-- catalyst:comment v=1 kind=Review severity=Blocker by=Claude -->` (keys are single words; kind is Review, Reply, Status, CI, or Loop; severity is Blocker, ShouldFix, or Suggestion; `by` is the platform or `AI`), else the visible prefix (`⚛️ [Catalyst][Claude] 🚫 **Blocker**`); values match without case and `should-fix` is accepted; an unknown key is ignored and a newer `v` still yields the known keys; a thread whose first comment an agent wrote stays open until resolved, whatever the login; the row carries the open threads by severity (`2 blockers, 5 should fix`)
  - **FR:rows.labels.colors** (P1): Row detail MUST carry `labels` with their colors, and `unblocks`, the PRs stacked on this one
  - **FR:rows.fields.applied** (P1): Row MUST carry `applied`: each of `autopilot`, `live`, `blocker`, `priority`, and `stretch` whose label the PR has
  - **FR:rows.fields.age** (P2): Row MUST carry the time of the last update and the age of the WIP label
  - **FR:rows.fields.size** (P2): Row MUST carry the added lines, the deleted lines, and the count of changed files, as GitHub counts them
  - **FR:rows.fields.activity** (P1): Row MUST carry the head commit (`head`) and the count of reviews, comments, and thread comments it read (`talk`)
- **FR:rows.blocked-by** (P1): The host MUST read the PRs that a PR waits on from the native GitHub dependency list, then from `Depends on` and `Blocked by` lines of the PR body, and never from free text
  - **FR:rows.blocked-by.stack** (P1): A PR whose base branch is the head branch of another open PR of the same repo MUST wait on that PR; a long-lived branch (`main`, `master`, `dev`, `develop`, `trunk`, `release…`) MUST NOT count
  - **FR:rows.blocked-by.row** (P1): The row MUST carry the open PRs it waits on, from the base branch and the body lines, and never a guess from PR numbers
  - **FR:rows.blocked-by.reason** (P2): The reason of the owner's PR that would take Autopilot and waits on an open PR MUST be `Waits on PR N to merge.`
- **FR:rows.reviewed** (P1): Host MUST say `You reviewed it: N open threads, no approval.` as the reason of another person's PR that the owner reviewed and did not approve, and give the open thread count, the review state, the last note, and its link in `detail.reviewed`
- **FR:rows.waiting.reason** (P1): Host MUST say `Waiting on {author}.` as the reason of another person's PR in a Waiting group when the generic reason would ask the owner to decide
- **FR:rows.escalated.reason** (P2): Host MUST say what holds a PR that the AI review escalated (open threads, failing checks, a merge conflict) in its reason, and keep the plain line when none is known
- **FR:rows.generic.reason** (P2): Host MUST NOT show `Your decision is due.` on a PR in Review, Waiting for the author, Wait, or On hold; each says its own cause
- **FR:rows.autopilot.blockers** (P1): Host MUST name a merge conflict or the failing checks as the reason of an Autopilot PR that no thread blocks, never `AI review clean`
- **FR:rows.autopilot.reason** (P1): Host MUST NOT say `AI review clean` as the reason of an Autopilot PR that no AI review covers at its head
- **FR:rows.blockers** (P1): Row MUST carry the blockers that the current PR data shows, never a label alone: each failing check with its name, state, and link; the count of unresolved review threads with the first author, a snippet, and a link; a merge conflict; the reviewers who asked for changes; and a missing required review
  - **FR:rows.blockers.label** (P1): Row MUST mark a PR whose Needs attention label the current data does not back by a blocker (`FR:rows.blockers`)
- **FR:rows.stale** (P1): Row MUST carry `stale` and `staleReason` when a `Needs:` label asks for a step that a blocker of `FR:rows.blockers` stops, such as `Needs: Review` with unresolved threads, failing checks, or a merge conflict, and MUST keep its group as the rules place it
- **FR:rows.type** (P2): Row MUST carry a type read from the title prefix
  - Types: feature, fix, song, album, AI, FR, docs, chore, CI, refactor, spec, perf, test, build, style, revert
  - **FR:rows.type.other** (P2): Row MUST carry the type `other` when the title has no known prefix
  - **FR:rows.type.focus** (P3): Row MUST read `FR #123: x` and `AI #123: x` titles as type FR or AI and feature `#123`
- **FR:rows.autopilot** (P2): Row MUST carry `autopilotAvailable`, false only when its repo does not support Autopilot (`FR:groups.autopilot.repo`)
- **FR:rows.labels** (P2): Row MUST carry `labelActions`: each of `autopilot`, `live`, `blocker`, `priority`, and `stretch` whose label the read found in the PR's repo or on the PR, and none while the repo's labels are unknown
- **FR:rows.draft** (P2): Row MUST carry a draft flag for the owner's own draft PR
- **FR:rows.feature** (P2): Row MUST carry the feature named in the title scope
- **FR:rows.milestone** (P2): Row MUST carry the milestone name, due date, and whether it is closed
  - **FR:rows.milestone.latest** (P2): Queue MUST mark a row `latest` when its milestone is the latest of its repo
  - Latest: the earliest-due open milestone that has open PRs, however far past due; a PR with no milestone is latest when its repo has no such milestone
  - ~~**FR:rows.milestone.latest.grace**~~: [deprecated: FR:rows.milestone.latest] Queue MUST treat a milestone up to 14 days past its due date as not yet past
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

### FR:overlay: Read what the AI found

Project Maintainer needs each PR's AI review to reach the board so that the board never asks them what an agent can decide.

- **FR:overlay.input** (P1): Report records — by `owner/repo#n`
  > - @req FR:$pr-report
- **FR:overlay.head** (P1): Queue MUST ignore a report whose head commit is not the PR's current head
  - **FR:overlay.pinned** (P2): Queue MUST keep a report that the host marks `pinned` for any head commit, and the host MAY add such reports to the file of the agents when it reads the queue
  > - @req FR:mine.state.report
- **FR:overlay.fields** (P1): Queue MUST carry these report fields on the row:
  - Verdict and why
  - Items, context, problem, proposal, and ask
  - Test steps and server
  - Holder and ETA
  - The tag of the ask
  - **FR:overlay.fields.words** (P2): Queue MUST cap each field at the word limit of the group that shows it, except the context, problem, and proposal of a Needs decision row (`FR:overlay.full`)
- **FR:overlay.group** (P2): Queue MUST honor a group the report forces
  - **FR:overlay.group.any** (P2): Queue MUST honor every group, Queued for AI, the sweep, Autopilot, and Waiting on others included
- **FR:overlay.ask** (P2): Queue MUST move an ask that exceeds the tag into the proposal when the row has no proposal
- **FR:overlay.full** (P1): Queue MUST keep the whole context, problem, and proposal of a Needs decision row, with its line breaks, and cut no word of it; the row summary stays short
  - **FR:overlay.ask.self** (P3): Queue MUST drop an ask that holds only a link or a pointer to a thread
- **FR:overlay.eta** (P3): Queue MUST format every ETA as `Mmm d hh:mm`
- **FR:overlay.answered** (P2): Queue MUST drop the decision ask from a row whose report marks it answered

### FR:hidden: See why a PR is hidden

Project Maintainer needs to see why a PR is missing from the queue so that a missing PR is a known count, not a mystery.

- **FR:rows.stalled** (P2): Queue MUST flag a row `stalled` with the reason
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
- ~~**FR:policy.order**~~: [deprecated: FR:list.rank] Policy MUST sort ties by the repos in `queue.first-repos`, in that order
  - **FR:policy.first-repos** (P3): Policy MUST take the first repos from `queue.first-repos`
- **FR:policy.owners** (P2): Policy MUST read every repo that is not archived, for each owner in `queue.owners`
  - **FR:policy.owners.new** (P3): Policy MUST include a repo created after the last read
  - **FR:policy.owners.wildcard** (P2): Policy MUST resolve a `queue.owners` entry with `*` against the known repos and owners, and read nothing for an entry that matches nothing known
- **FR:policy.focus.ignore** (P1): Policy MUST ignore old `queue.focus` and `queue.focus-milestones` entries, so they change no group, count, hidden PR, or Autopilot availability
- **FR:policy.ignore.legacy** (P2): Policy MUST read an old `queue.ignore` entry as an exclusion: a repo entry as in `queue.exclude-repos`, and an `owner/repo#n` entry as in `queue.exclude`; Policy MUST NOT mark a row ignored, and MUST NOT write `queue.ignore`
- **FR:policy.exclude-repos** (P2): Policy MUST take the repos for `FR:mine.excluded` from `queue.exclude-repos`
- **FR:policy.emoji** (P3): Policy MUST take the repo emoji for `FR:rows.emoji` from `queue.emoji`
- **FR:policy.names** (P3): Policy MUST take the display name of a repo from `queue.names`, as `owner/repo=name` entries, and list them in `names`
- **FR:policy.repos** (P3): Policy MUST list the known repos from `queue.emoji` and `queue.owners`, less the repos in `queue.exclude-repos`, in `repos` with their collection

### NFR:perf: Build the board fast

- **NFR:perf.build** (P2): Queue MUST build the board of 600 PRs with long threads in well under 60 ms once warm, and MUST build the wait pattern of a policy once, not once for each comment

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
- **FR:$pr-report** (P1): **`PrReport`** — What an AI review found about one PR.
  - `verdict` (string) — `approve` or `changes`
  - `why` (string, optional) — Reason for the verdict, under 20 words
  - `items` (string[], optional) — Unposted review items, each under 10 words
  - `context`, `problem`, `proposal` (string, optional) — Decision text, each under 20 words
  - `ask` (string, optional) — The one question for the owner
  - `steps` (string[], optional) — Live test steps, each under 10 words
  - `server` (string, optional) — Link of a running test server
  - `holder` (string, optional) — Who holds the PR
  - `eta` (string, optional) — Review ETA, ISO 8601
  - `group` (string, optional) — A group the report forces
  - `answered` (boolean, optional) — The owner answered the ask
  - `headSha` (string) — Head commit the record covers
- **FR:$pr-comment** (P1): **`PrComment`** — The owner's note on one PR.
  - `key` (string) — `owner/repo#n`
  - `text` (string) — The instruction
  - `at` (string) — Save time, ISO 8601

## Architecture Constraints

None

## External Dependencies

- Genesis config-settings
