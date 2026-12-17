---
id: reactor/queue
title: Reactor Queue
description: Library that sorts the owner's open pull requests into attention groups, in one order, one next step each.
dependencies:
  - cli-pr-report
  - reactor/actions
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
- **FR:list.input** (P1): Saved actions and comments (@req FR:reactor/actions/$pr-action) — the owner's marks, taken with the facts and applied in the groups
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
  - Paused
  - Needs decision
  - Needs live test, by label or by the owner's own live validation checklist (`FR:groups.live.checklist`)
  - The remaining groups, by who wrote the PR
  - Pending AI action comes first of all when the owner set an action or comment (`FR:groups.pending`)
- **FR:groups.pending** (P1): Pending AI action: Queue MUST place a PR here while the owner has an action or comment on it
  > - @req FR:reactor/actions/set.one
  > - @req FR:reactor/actions/comment.pending
  - **FR:groups.pending.except** (P1): Queue MUST leave a PR with Snooze out of this group
    - Queue MUST also leave out a PR with Live test once a server runs
  - **FR:groups.pending.live** (P1): Queue MUST place a PR with Live test and no running server here, never in Needs live test
  - **FR:groups.pending.threads** (P1): Queue MUST place the owner's PR here while it has an open thread the owner started
    - The PR goes here instead of a Needs Autopilot group
    - The PR leaves this group when the sweep resolves the thread
  - **FR:groups.pending.unreviewed** (P1): Queue MUST place another person's PR here until the AI review sets a verdict
    - The PR must meet the other conditions of Needs approval and Needs review
    - The row MUST carry the review ETA while no verdict exists
  - **FR:groups.pending.sort** (P2): Queue MUST sort this group by action age, oldest first
- **FR:groups.approval** (P1): Needs approval: Queue MUST place another person's PR here when all of these hold:
  - It is not a draft and not paused
  - The owner has no approval on it and started no unresolved thread on it, whether or not an earlier thread of the owner is resolved
  - The report verdict is `approve`
  - **FR:groups.approval.sort** (P2): Queue MUST sort this group by changed lines, fewest first
- **FR:groups.decision** (P1): Needs decision: Queue MUST place a PR here when the report escalates it
  - **FR:groups.decision.ack** (P1): Queue MUST also place a PR here when the owner asked to answer before a thread resolves
  - **FR:groups.decision.fields** (P1): Row MUST carry context, problem, and proposal, each under 20 words
  - **FR:groups.decision.items** (P2): Row MUST carry the items of an unposted review, each under 10 words
  - **FR:groups.decision.ai** (P1): Queue MUST NOT place a PR here when the report can decide it
- **FR:groups.review** (P1): Needs review: Queue MUST place another person's PR here when all of these hold:
  - It is not a draft and not paused
  - The owner has no approval on it and started no unresolved thread on it
  - It has a report with a verdict other than `approve`
  - **FR:groups.review.blocker** (P1): Row MUST carry the blocker in under 20 words
  - **FR:groups.review.eta** (P2): Row MUST carry the review ETA as `Mmm d hh:mm` only while no verdict exists
    - Queue MUST drop the ETA once a verdict exists
  - **FR:groups.review.sort** (P2): Queue MUST sort this group by changed lines, fewest first
- **FR:groups.live** (P1): Needs live test: Queue MUST place a PR with the label `Needs: Live test` here
  - **FR:groups.live.checklist** (P1): Queue MUST also place the owner's non-draft PR here when its description has a live validation heading with a checklist, with no label; the app never writes the label
  - **FR:groups.live.server** (P2): Row MUST carry the link of a running server when the report names one
  - **FR:groups.live.steps** (P2): Row MUST carry test steps, each under 10 words
  - **FR:groups.live.sort** (P2): Queue MUST sort this group by running server first, then fewest changed lines
- **FR:groups.autopilot-approved** (P1): Needs Autopilot, approved: Queue MUST place the owner's PR here when all of these hold:
  - It is approved
  - It lacks the Autopilot label
  - It is not in live test
  - **FR:groups.autopilot-approved.sort** (P2): Queue MUST sort this group by changed `.xe/` lines, fewest first, then by changed lines
- **FR:groups.autopilot** (P1): Needs Autopilot: Queue MUST place the owner's PR here when all of these hold:
  - It is not approved
  - It lacks the Autopilot label
  - It is not in live test
  - **FR:groups.autopilot.sort** (P2): Queue MUST sort this group by changed `.xe/` lines, fewest first, then by changed lines
- **FR:groups.sweep** (P1): Autopilot needs sweep: Queue MUST place the owner's Autopilot PR here when all of these hold:
  - It is not paused
  - It is not in live test
  - Its holder is the owner
  - **FR:groups.sweep.sort** (P2): Queue MUST sort this group by time since update, oldest first
- **FR:groups.autopilot-review** (P1): Autopilot in progress: Queue MUST place the owner's other Autopilot PR here when all of these hold:
  - It is not paused
  - It is not in live test
  - **FR:groups.autopilot-review.sort** (P2): Queue MUST sort this group by time since update, oldest first
  - **FR:groups.autopilot-review.title** (P2): Queue MUST NOT word the title of this group as needs review
- **FR:groups.paused** (P1): Paused: Queue MUST place a PR with the label `Status: Paused` here
- **FR:groups.changes** (P1): Pending changes: Queue MUST place another person's non-draft PR here when it has an unresolved thread the owner started
- **FR:groups.others** (P1): Waiting on others: Queue MUST place another person's approved PR here
  - It sits in a focus milestone
  - **FR:groups.others.focus** (P2): Queue MUST also place the owner's PR in a focus repo here, draft or not, unless a rule above places it
    - Staff merge it, so the owner takes no action and Autopilot is off
    - Row MUST carry the reason `Staff merge this PR. Autopilot is off here.`
  - **FR:groups.others.never** (P2): Queue MUST NOT place a PR here in an Autopilot group
  - **FR:groups.others.sort** (P2): Queue MUST sort this group by changed lines, fewest first
  - Queue MUST list this group after Pending changes and before Does not fit
- **FR:groups.unasked** (P1): Others' PRs: Queue MUST place a PR here that no rule above places and that the policy would otherwise drop: another person's draft, another person's PR the owner approved, a focus-repo PR the owner did not write or review, and another person's PR that does not ask the owner with no agent on it
  - **FR:groups.unasked.last** (P1): Queue MUST list this group last, after Does not fit, with action `wait`
  - **FR:groups.unasked.why** (P2): Row MUST carry in its details the reason it sits here: `Draft`, `You approved it`, `Focus repo, not yours`, or `Does not ask you`
  - **FR:groups.unasked.exclude** (P1): Queue MUST NOT place a PR here that `queue.exclude` or `queue.exclude-repos` names; exclusions win
  - **FR:groups.unasked.sort** (P3): Queue MUST sort this group by repo, then number
- **FR:groups.fit** (P2): Does not fit: Queue MUST place a PR here when no group matches, with the reason it fits nowhere
  - ~~**FR:groups.fit.focus**~~: [deprecated: FR:groups.others.focus] Queue MUST place the owner's PR in a focus repo here
  - **FR:groups.fit.rare** (P2): Queue MUST place a PR here only when the report forces this group
  - **FR:groups.fit.reason** (P2): Row MUST carry in its details the reason it fits nowhere
    - Source: the report `why`, else the rule that placed it
- **FR:groups.sort.repo** (P2): Queue MUST sort Needs decision, Paused, and Does not fit by first repos, a repo that no first repo names first, then repo and PR number
  - Queue MUST sort Pending changes by changed lines, fewest first
- **FR:groups.approved** (P1): Queue MUST treat the owner's own PR as approved when another person approved it or GitHub reports it approved
- **FR:groups.author** (P2): Row MUST carry the author of every PR the owner did not write
- **FR:groups.holder** (P2): Queue MUST take the holder of an Autopilot PR from the repo's own PR reconcile result
  - **FR:groups.holder.fallback** (P2): Queue MUST use the label `Needs: Attention` as the holder when no result exists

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
- **FR:mine.focus** (P1): Queue MUST keep a PR in a `queue.focus` repo only when the owner wrote or reviewed it
  - **FR:mine.focus.sweep** (P2): Queue MUST also keep a focus-repo PR that the sweep tracks
    - The sweep tracks a PR when a report record names it
- **FR:mine.focus.milestone** (P2): Queue MUST also keep a focus-repo PR whose milestone the policy `queue.focus-milestones` lists for that repo, whoever wrote it
- ~~**FR:mine.ignored**~~: [deprecated: FR:policy.ignore.legacy] Queue MUST keep a PR in a `queue.ignore` repo and mark it `ignored`
- **FR:mine.excluded** (P2): Queue MUST place a PR in a `queue.exclude-repos` repo in no scope
  - **FR:mine.excluded.wildcard** (P2): Queue MUST read `*` in a `queue.exclude-repos` entry as any run of characters, so `owner/*` excludes every repo of an owner
  - **FR:mine.excluded.apply** (P1): Queue MUST export one function that removes from a built list every row, live reference, and known repo in an excluded repo or named by `queue.exclude`, so a host can apply the current policy to a saved list
    - **FR:mine.excluded.apply.counts** (P1): The function MUST also drop an excluded PR from `hiddenPrs`, and MUST set `stalled` and `hidden` from what is left, so no count holds a PR the policy excludes
- **FR:mine.others** (P1): Queue MUST keep another person's draft, and another person's PR the owner approved, out of every group that asks the owner, and show them in Others' PRs (`FR:groups.unasked`)
  - **FR:mine.others.keep** (P1): Queue MUST keep another person's approved PR that sits in a focus milestone
    > - @req FR:groups.others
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
  - **FR:rows.fields.age** (P2): Row MUST carry the time of the last update and the age of the WIP label
- **FR:rows.type** (P2): Row MUST carry a type read from the title prefix
  - Types: feature, fix, song, album, AI, FR, docs, chore, CI, refactor, spec, perf, test, build, style, revert
  - **FR:rows.type.other** (P2): Row MUST carry the type `other` when the title has no known prefix
  - **FR:rows.type.focus** (P3): Row MUST read `FR #123: x` and `AI #123: x` titles as type FR or AI and feature `#123`
- **FR:rows.draft** (P2): Row MUST carry a draft flag for the owner's own draft PR
- **FR:rows.feature** (P2): Row MUST carry the feature named in the title scope
- **FR:rows.milestone** (P2): Row MUST carry the milestone name and due date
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
  > - @req FR:mine.state.report
- **FR:overlay.fields** (P1): Queue MUST carry these report fields on the row:
  - Verdict and why
  - Items, context, problem, proposal, and ask
  - Test steps and server
  - Holder and ETA
  - The tag of the ask
  - **FR:overlay.fields.words** (P2): Queue MUST cap each field at the word limit of the group that shows it
- **FR:overlay.group** (P2): Queue MUST honor a group the report forces
  - **FR:overlay.group.any** (P2): Queue MUST honor every group, Pending AI action, the sweep, Autopilot, and Waiting on others included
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
  - `stalled` counts the flagged rows
- **FR:hidden.count** (P2): Queue MUST count every PR read and kept off the list as hidden: a PR the policy excludes, and an Others' PR while `queue.show-others` is off
  - **FR:hidden.why** (P2): Queue MUST list each hidden PR in `hiddenPrs` with the reason: `excluded` (a PR named in `queue.exclude` or in a `queue.exclude-repos` repo), or, while `queue.show-others` is off, `draft`, `approved`, `focus`, or `others`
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
- **FR:policy.release** (P2): Policy MUST take the repos that offer release actions from `queue.release-repos`
- **FR:policy.focus** (P2): Policy MUST take the repos for `FR:mine.focus` from `queue.focus`
- **FR:policy.focus-milestones** (P2): Policy MUST take the milestones for `FR:mine.focus.milestone` from `queue.focus-milestones`, as `owner/repo=name` entries
- ~~**FR:policy.ignore**~~: [deprecated: FR:policy.ignore.legacy] Policy MUST take the repos for `FR:mine.ignored` from `queue.ignore`
- **FR:policy.ignore.legacy** (P2): Policy MUST read an old `queue.ignore` entry as an exclusion: a repo entry as in `queue.exclude-repos`, and an `owner/repo#n` entry as in `queue.exclude`; Policy MUST NOT mark a row ignored, and MUST NOT write `queue.ignore`
- **FR:policy.show-others** (P2): Policy MUST take from `queue.show-others` whether the Others' PRs group shows; it defaults to `true`, and only the word `false` turns it off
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
  - `snoozed` (number, optional) — PRs left out by a snooze; omitted when none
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
  - `detail` (object, optional) — Report fields, author, type, feature, milestone, lines, times, and marks from `FR:rows.fields` and `FR:overlay.fields`
- **FR:$queue-facts** (P1): **`QueueFacts`** — Normalized GitHub state of one open PR.
  - `url`, `repo`, `number`, `title`, `author`, `draft`, `body` — Identity, kind, and description
  - `createdAt`, `updatedAt`, `headAt` (string, `headAt` optional) — ISO 8601 times of creation, last update, and head commit
  - `mergeable` (string) — GitHub merge state, such as `CONFLICTING`
  - `headOid` (string) — Head commit the reviews are checked against
  - `labels`, `assignees`, `requested` (string[]) — Labels, assignees, and requested reviewers
  - `reviews` (`{ author, state, body?, commitOid? }[]`) — Reviews, each with the commit it covers
  - `checks` (`{ name, state, startedAt?, required? }[]`) — CI check results, where state is `pass`, `fail`, `pending`, `action`, or `skip`
  - `threads`, `comments`, `files`, `pendingReview` (optional) — Fetched only for kept PRs
  - `milestone` (`{ name, dueOn? }`, optional) — The PR's milestone

## Architecture Constraints

None

## External Dependencies

- Genesis config-settings
