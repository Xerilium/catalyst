---
id: reactor/actions
title: Reactor Actions
description: Acts on a PR the moment the owner picks an action, through GitHub or a recorded request for an agent.
dependencies:
  - reactor/queue
  - reactor/queue-feed
  - repo-labels
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor Actions

## Purpose

Let the owner decide in one click and see the result at once: the host does the plain GitHub steps itself, and records a request for each step an agent does.

## Scenarios

### FR:set: Act on a PR

Project Maintainer needs to pick an action on a PR so that it happens now, with a clear result.

- **FR:set.@http** (P1): Interface: HTTP on the loopback address
  > - @req FR:reactor/queue-feed/fresh.@http
  - **FR:set.@http.list** (P1): `GET /api/actions` answers the saved snoozes, the queued requests, and the comments
  - **FR:set.@http.put** (P1): `PUT /api/actions/{owner}/{repo}/{number}` with one action; answers the result of `FR:set.result`
  - **FR:set.@http.clear** (P1): `DELETE /api/actions/{owner}/{repo}/{number}` clears a snooze or a queued request
- **FR:set.input** (P1): Action (@req FR:reactor/queue/$pr-action) — one saved action per PR
- **FR:set.kinds** (P1): Host MUST accept these actions, in this order:
  - `done`, `refresh`: read this one PR again now (`FR:refresh`)
  - `review`: ask an agent to review the PR (`FR:dispatch`)
  - `snooze`: move the PR to Snoozed until the coming Monday at 00:00 local time (`FR:snooze`)
  - `approve`: submit an approving review (`FR:approve`)
  - `ready`: take a draft PR out of draft (`FR:ready`)
  - `autopilot`: add the Autopilot label, then ask an agent to sweep the PR
  - `sweep`: ask an agent to sweep the PR (`FR:dispatch`)
  - `live`: add or remove the label `Needs: Live test` (`FR:label`)
  - `blocker`, `priority`, `stretch`: add or remove the label `Release: Blocker`, `Release: Priority`, or `Release: Stretch` (`FR:label`)
  - `assist`: ask an agent to move the PR forward (`FR:dispatch`)
  - **FR:set.kinds.autopilot** (P2): Host MUST refuse `autopilot` with status 409 and `Autopilot isn't available in this repo.` for a PR whose repo does not have the Autopilot label
    > - @req FR:reactor/queue/groups.autopilot.repo
  - **FR:set.kinds.text** (P3): Host MUST give each kind a one-line description, such as `Done: I did it, refresh the row`
- **FR:set.ended** (P1): An ask for the AI MUST stop holding its PR once it has no open request
- **FR:set.result** (P1): Host MUST answer an action with a result: `message` (one plain line), and when they apply, `label`, `added`, `request`, and `until`
- **FR:intent** (P1): Host MUST write the intent of each action to a durable journal under `~/.xe/reactor/` before it does anything else, answer at once with `pending` and the intent id, and run the action from the journal
  - **FR:intent.journal** (P1): A local action, a snooze, MUST run before the answer; a request that is no action MUST fail as before with nothing journaled
  - **FR:intent.resume** (P1): At start, Host MUST resume each intent that did not end, and MUST NOT do one twice that an earlier run did
  - **FR:intent.resume.locked** (P0): Host MUST resume intents only once it holds the driver lock, and MUST skip one the journal on disk no longer holds as unfinished, so two hosts never send the same write
  - **FR:intent.pending** (P1): Host MUST list the intents in flight and the failed ones of the last 10 minutes, with their plain cause, in `GET /api/actions` as `pending`, and on each row as `intents`, so a reloaded page shows the rows as pending
  - **FR:intent.context** (P1): The answer of an action that runs in the background MUST say what it works on: the action and the PR by its friendly name, as in `Working on it: approving Premiere 5.`
  - **FR:intent.effect** (P1): Host MUST show the effect of an intent in flight on the board at once: a flag it adds or removes shows or goes on the row, with no wait for the next read
  - **FR:intent.speed** (P2): Host MUST NOT start a process for the GitHub sign-in at each action, MUST read the PR again with the detail and the full read together, and the host log records the time of each step
  - **FR:set.result.error** (P1): Host MUST answer a failed action with a status and a plain message, and MUST leave the PR as it was
- **FR:set.one** (P1): Host MUST keep at most one saved action per PR
  - Only `snooze` and a queued request are saved; every other action is done when the host answers
  > - @req FR:reactor/queue/groups.pending
- **FR:set.store** (P1): Host MUST save every saved action to a file in `.xe/reactor` of the user's home folder
  - **FR:set.store.atomic** (P2): Host MUST write the file atomically
  - **FR:set.store.shape** (P2): Host MUST ignore a saved action that is not an action

### FR:refresh: Read one PR now

Project Maintainer needs to read one stale row again so that it is right without a full read.

- **FR:refresh.one** (P1): Host MUST read the PR from GitHub again, rebuild the list with that PR's new facts, and tell the page
  - **FR:refresh.one.closed** (P2): Host MUST drop the row when the PR is no longer open
  - **FR:refresh.one.fallback** (P2): Host MUST read the whole list when it has no list to patch
  - **FR:refresh.one.overtaken** (P1): When a full read begins during the read of one PR, Host MUST wait for the full read to end and then patch its list with the PR again, up to 3 times, in place of a second full read, so the PR is on the board when the read ends

### FR:approve: Approve a PR

Project Maintainer needs one click to approve so that no agent is needed.

- **FR:approve.review** (P1): Host MUST submit an approving review on the PR with the owner's own GitHub token, and answer the result
  - **FR:pin** (P1): Host MUST pin or unpin a PR on `PUT /api/actions/{key}` with `{kind: 'pin', op: 'add' | 'remove'}`, at once, with no agent and no GitHub call
    - **FR:pin.keep** (P1): Host MUST keep the pins in `~/.xe/reactor/pins.json`, written in one step, for at most 200 PRs, newest first
  - **FR:draft.confirm** (P1): Host MUST answer 409 with `{message, confirm: 'draft-review'}` to an action that asks an AI session to work on a PR with a draft review of the owner, and MUST queue it only when the request repeats with `confirm: true`; Autopilot is the one exception: it MUST add the label, take the draft out of draft, and queue its sweep with no confirm, because Autopilot is the owner's "done" act
  - **FR:request-changes** (P1): Host MUST submit a separate Request changes review on `POST /api/actions/{key}` with `{kind: 'request-changes', body?}`, with the owner's own GitHub token and without holding the PR
  - **FR:ready** (P1): Host MUST take a draft PR out of draft on `PUT /api/actions/{key}` with `{kind: 'ready'}`, with the owner's own GitHub token and no agent, and read the PR again
    - It answers `Took {repo name} {n} out of draft.`
    - It refuses with 409 when the PR is not a draft, and with 403 and GitHub's plain reason when the owner cannot edit the PR
    - Only an owner click starts it: no agent, no Auto-sweep run, and no queued request
  - **FR:ready.history** (P1): Host MUST write one History entry for each `ready`, done or failed with its cause
- **FR:assign** (P1): Host MUST set whose turn a PR is on `PUT /api/actions/{key}` with `{kind: 'assign-me'}`, `{kind: 'hand-off', assignee}`, or `{kind: 'assign-back'}`, with one write to GitHub with the owner's own token and one History entry
    - A hand-off MUST also let Reactor let go of the PR and mark it handed off
    - Assign-me on a bot PR that GitHub will not assign MUST keep the local mark of `FR:queue/rows.adopted` and say so
  - **FR:assign.pick** (P2): Host MUST answer `GET /api/collaborators?repo=` with the people who can be assigned in the repo, for the hand-off picker
- **FR:re-request-review** (P1): Host MUST ask again the reviewers whose last review asked for changes on `PUT /api/actions/{key}` with `{kind: 're-request-review'}`, with one GitHub write by the owner, say plainly when no reviewer asked for changes, and read the PR again; a PR that waits on its reviewer lists the action as valid
- **FR:author.rule** (P0): Host MUST refuse Autopilot on a PR the owner did not author, and approve and request changes on a PR the owner authored, with a plain `Blocked:` reason and no write, for a click, a saved action, and an action of Tori; a PR the owner took over counts as the own
- **FR:approve.bot** (P1): Host MUST accept approve on a bot PR, taken over or not, and refuse Autopilot and Loop then Autopilot there
  - **FR:approve.bot.merge** (P0): Approve and merge MUST approve a bot PR as the owner, apply Autopilot so the owner applied it last, and record the takeover; only the owner's click starts it
- **FR:loop.run** (P1): Loop and Loop then Autopilot MUST queue one request of kind `loop` through the normal driver path (limits, claims, History, activity rows, memory hold, notices, Start anyway), with one open Loop for each PR that counts as one session and that the owner can cancel, and a History line of the result
- **FR:loop.command** (P1): The command of a Loop in a Catalyst repo MUST be `/catalyst:pr-loop {pr}`, and no repo setting changes it; any other repo follows `FR:dispatch.command.loop`
- **FR:loop.noask** (P0): The prompt of a Loop MUST say that nobody answers, send every question to the owner as a `REACTOR-QUESTION`, and ask for one final `REACTOR-LOOP: clean | dirty | escalated` line, so the run never stalls on a question
- **FR:loop.cost.owner** (P0): Only the click of the owner starts a Loop: Auto-sweep, a brief, a follow-up, and Tori by herself MUST NOT; Tori MAY only propose it on a card, and the Confirm of the owner starts it
- **FR:loop.cost.host** (P1): Host MUST answer the first Loop of a session with a 409 and `confirm: loop-cost` until the click carries `confirm`, and never when `queue.loop.confirm` is `false`
- **FR:loop.autopilot** (P0): Loop then Autopilot MUST add the Autopilot label through the normal Autopilot path only when the loop ends clean, MUST write History `Added Autopilot after a clean loop (chosen by you)` and a notice, and on a PR with Autopilot on or a PR of someone else MUST be blocked
- **FR:loop.autopilot.clean** (P0): A loop ends clean only when its run is done, its report says `clean` and asks nothing, and the PR shows no unresolved thread, failing check, conflict, or change request; any other end MUST add no label, clear the saved action, and raise a notice with the reason and the open items, or a decision when the loop asked a question
- **FR:loop.autopilot.once** (P0): The chain MUST be saved on the request and marked spent before the label goes on, so a double click or a restart in the middle of a loop adds the label at most once
- **FR:loop.resume** (P0): The answer of the owner to the question of a Loop MUST start a fresh Loop of the PR with the answer as context and the same Autopilot chain, with no second click on Loop
- **FR:loop.timeout** (P1): A Loop MUST have its own run time limit, `queue.loop.timeoutMin` (5 to 1440, default 120, longer than the standard limit), and a Loop that passes it MUST end with the reason `Timed out after N min`, run no second time, clear the chain, and add no Autopilot
  - **FR:assign.fork** (P1): Host MUST refuse `assign-me` and `hand-off` on a PR whose branch is in a fork with 403 and a plain reason, and write nothing
  - **FR:bot.rebase.scope** (P1): Host MUST ask only Dependabot (a comment) or Renovate (the `rebase` label, taken off first when the PR has it, so GitHub fires a new event) to rebase, and MUST refuse any other bot with 400 and write nothing
  - **FR:request-changes.identity** (P1): When the owner gives no text, Host MUST post the default Request changes text with the agent prefix `🤖 [AI]`, so a reader and the queue rules can tell Reactor wrote it
  - **FR:autopilot.ready** (P1): The owner's Autopilot action MUST take a draft PR out of draft first, then add the Autopilot label, then ask an agent to sweep the PR
    - A PR that is not a draft (409) skips the first step
    - A refusal such as no right to edit (403) stops the action with its reason and adds no label
    - The result `{ready: true}` and one History entry cover both steps
    - An agent and Auto-sweep never add the label or take a PR out of draft
  - **FR:approve.review.own** (P2): Host MUST refuse with GitHub's plain reason when the owner cannot approve the PR, such as their own PR
- **FR:approve.nomerge** (P1): Host MUST NOT merge, close, take a PR out of draft, or comment on a PR as part of an approval
  > - @req FR:reactor/queue-feed/private.write.allow

### FR:label: Set a label on a PR

Project Maintainer needs to flag a PR as a live test, blocker, priority, or stretch with one click so that the queue sorts it.

- **FR:label.toggle** (P1): Host MUST add the label when the PR lacks it and remove it when the PR has it, or follow an explicit `op` of `add` or `remove` in the request
  - **FR:label.importance** (P2): Host MUST remove the other importance labels (Blocker, Priority, Stretch) of a PR when it sets one, in the same action, so one refresh follows and a PR with two of them heals on the next set
  - **FR:label.replace** (P2): Host MUST take a `replaces` flag kind in a set-label request, remove that label and add the new one in one action, with one journal entry, one intent and one refresh; the intent effect MUST drop the replaced flag from the row at once
  - **FR:label.toggle.idempotent** (P2): Host MUST treat adding a label the PR has, or removing one it lacks, as done
- **FR:label.name** (P1): Host MUST name the label as the PR's repo does: `labels.names` in the repo's `.xe/config/catalyst.json`, else the standard name for the repo's `labels.style`
  > - @req FR:repo-labels/catalog
  - **FR:label.name.missing** (P1): Host MUST fail with a plain message when the repo has no such label, and MUST NOT create one
- **FR:label.undo** (P2): Host MUST let the page undo a label change by the reverse `op`

### FR:snooze: Snooze a PR

Project Maintainer needs to park a PR until Monday so that it leaves the work groups and still shows where it went.

- **FR:snooze.until** (P1): Host MUST save the snooze with its end time and keep it until then
  - **FR:snooze.until.expire** (P1): Host MUST end a snooze at its end time, with no owner step, and tell the page
- **FR:snooze.group** (P1): The queue MUST place a snoozed PR in the Snoozed group under On hold (`FR:reactor/queue/groups.snoozed`)

### FR:dispatch: Ask an agent

Project Maintainer needs to hand a step to an agent with one click so that each kind of repo runs the right command.

- **FR:run-now** (P0): Host MUST accept the action `run-now` on a PR and queue its next AI action (a review for an unreviewed PR, a sweep for the rest) as an owner request, which starts before all Auto-sweep work and ends a hold by the WIP label that waits for it
- **FR:dispatch.record** (P1): Host MUST record each agent step as a request with `id`, `key`, `kind`, `repoClass`, `command`, `status`, and `at`, in a file in `.xe/reactor` of the user's home folder
  - **FR:dispatch.record.once** (P2): Host MUST keep one open request per PR and kind, so a second click does not queue it twice
  - **FR:dispatch.record.through** (P2): Host MUST have a request of the owner, and its claim, on the disk before the call that makes it returns
  - **FR:dispatch.record.atomic** (P2): Host MUST write the file atomically
- **FR:dispatch.command** (P1): Host MUST name the command of a `review` or `sweep` request by the repo's class
  - **FR:dispatch.command.catalyst** (P1): A Catalyst repo (one with `.xe/config/catalyst.json`) MUST default to `/catalyst:pr-review {pr}` and `/catalyst:pr-sweep {pr}`
  - **FR:dispatch.command.catalyst.fixed** (P2): A Catalyst repo's commands MUST stay fixed: no setting changes them
  - **FR:dispatch.command.repo** (P1): The owner MUST be able to set a Sweep, Review, and Update command for each repo that is not a Catalyst repo, saved as JSON text in the key `queue.repo-commands`
    - `{pr}` stands for the PR number and `{repo}` for `owner/repo`
  - **FR:dispatch.command.sweep** (P1): With no Sweep command for the repo, a sweep MUST run the Update command on a PR the signed-in owner authored and the Review command on any other PR
  - **FR:dispatch.command.fallback** (P1): With no Review or Update command for the repo, the command MUST be the bundled generic guidance, copied word for word from the owner's own PR sweep worker for a non-Catalyst repo; the data MUST name its source and each change made to it, and Reactor MUST NOT read it from any path at run time; the bundled guidance, loop included, MUST tell the run to tag each comment `⚛️ [Catalyst]`, and the update and loop guidance to resolve each thread its reply settles, after the fix is pushed, leaving open only a question or a hold
  - **FR:dispatch.command.loop** (P1): A repo that is not a Catalyst repo MUST run its own `loop` command when it has one, else the bundled loop guidance, composed from one snippet for each step: the review step runs the review command of the repo (its setting, else an installed `/pr-review` or equivalent) or is done by the agent, and the update step does the same with `/pr-update`, so the text never names a command the repo lacks; the guidance allows 5 rounds, never merges or labels, escalates with `REACTOR-QUESTION`, and ends with `REACTOR-LOOP: clean | dirty | escalated`; the commands of a repo MUST apply only to a repo that is not a Catalyst repo, and a command saved for a Catalyst repo MUST be ignored
- **FR:dispatch.assist** (P2): An `assist` request MUST carry no command; the agent that takes it decides what the PR needs

### FR:comment: Leave an instruction on a PR

Project Maintainer needs to leave a note on a PR so that AI acts on it as an instruction.

- **FR:refresh.threads** (P1): The owner's Refresh of their PR with open threads MUST queue a sweep of it; a read by Reactor itself MUST NOT
- **FR:loop.menu** (P1): The PR action menu, the row menu, and the top bar menu MUST list Review, Loop (`Uses more tokens`), and Loop then Autopilot (`Runs a loop. Adds Autopilot only if it ends clean.`) below Sweep and above Live test, only on a PR the owner authored and only when the host lists the action as valid. They MUST NOT be a button of the pane toolbar or the Focus action row; Focus lists them in More.
- ~~**FR:loop.split**~~: [deprecated: FR:loop.menu] A button that offered Review on a PR of the owner as a split button. Review, Loop, and Loop then Autopilot are in the menus only.
- **FR:loop.cost** (P1): The first Loop or Loop then Autopilot of a session MUST ask the owner, in the shared confirmation popover (`FR:reactor/board-page/ui.confirm`), to Start or Cancel after a one-line cost note, with a Don't ask again box that sets `queue.loop.confirm` to `false`

- **FR:comment.@http** (P1): Interface: `PUT` and `DELETE` on `/api/comments/{owner}/{repo}/{number}`
- **FR:comment.input** (P1): Comment (@req FR:reactor/queue/$pr-comment) — one per PR
- **FR:comment.coexist** (P2): Host MUST keep a comment and a saved action on one PR together
- **FR:comment.pending** (P1): Host MUST report a PR with a comment as having an action pending
  > - @req FR:reactor/queue/groups.pending
- **FR:comment.edit** (P2): Host MUST replace the comment on a second `PUT` and remove it on `DELETE`
- **FR:comment.instruction** (P1): AI MUST treat the comment text as an instruction and clear it when done

### FR:milestone: Set the milestone of a PR

Project Maintainer needs to move a PR to a milestone so that release planning stays right without a visit to GitHub.

- **FR:milestone.@http** (P2): Interface: `GET /api/milestones?repo=` and `PUT /api/milestone/{owner}/{repo}/{number}`
- **FR:milestone.list** (P2): Host MUST answer the open milestones of a repo, earliest due date first, then those with no due date by name in version order
- **FR:milestone.set** (P2): Host MUST set or remove the milestone of a PR only on the owner's click, with the owner's own token and no agent
- **FR:milestone.create** (P2): Host MUST create a milestone with a title and an optional due date, then set it on the PR
  - **FR:milestone.create.exists** (P3): Host MUST refuse a title that GitHub does not accept with a plain reason
  - **FR:milestone.create.partial** (P3): When the milestone exists but the PR does not get it, Host MUST say so
- **FR:milestone.history** (P3): Host MUST write one History entry for each milestone change, done or failed with its cause

### FR:blocks: Set which PRs wait on each other

Project Maintainer needs to say what a PR waits on, and which PRs wait on it, so that the queue puts the work in the right order.

- **FR:blocks.@http** (P2): Interface: `GET` and `PUT` on `/api/blocked-by/{owner}/{repo}/{number}` (what the PR waits on) and `/api/blocks/{owner}/{repo}/{number}` (what waits on the PR)
- **FR:blocks.list** (P2): Host MUST answer each other open PR of the repo, whether the wait is there, and why it cannot change when it cannot
- **FR:blocks.line** (P1): Host MUST record the wait as a `Depends on #N` line in the body of the waiting PR (@req FR:reactor/queue/rows.blocked-by)
  - **FR:blocks.line.safe** (P0): Host MUST add or remove only that dependency line, and MUST keep all other body text
    - A line that lists only PR numbers loses only the one number
  - **FR:blocks.line.text** (P1): Host MUST NOT change a dependency line that has other text
  - **FR:blocks.line.fresh** (P1): Host MUST read the body again immediately before each write
- **FR:blocks.cycle** (P1): Host MUST refuse, before any write, a choice that makes a PR wait on itself through other PRs
- **FR:blocks.partial** (P2): Host MUST name each PR that it could not change
- **FR:blocks.click** (P1): Host MUST write only on the owner's click, with the owner's own token and no agent
- **FR:blocks.history** (P3): Host MUST write one History entry for each save, done or failed with its cause

## Data Model

- **FR:$dispatch-request** (P1): **`DispatchRequest`** — One step an agent is to do.
  - `id` (string) — Unique
  - `key` (string) — `owner/repo#n`
  - `kind` (string) — `review`, `sweep`, or `assist`
  - `repoClass` (string) — `catalyst` or `other`
  - `command` (string, optional) — The command with `{pr}` and `{repo}` filled in
  - `runIn` (string, optional) — `local` or `cloud`: where this one request runs, over the setting
  - `status` (string) — `queued`, `claimed`, `done`, `failed`, or `cancelled`
  - `at` (string) — Record time, ISO 8601

## Architecture Constraints

- Host MUST do GitHub writes only through one writer module, so no route calls a GitHub endpoint itself
  > - @req FR:reactor/queue-feed/private.write

## External Dependencies

None
