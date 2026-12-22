---
id: reactor/actions
title: Reactor Actions
description: Acts on a PR the moment the owner picks an action, through GitHub or a recorded request for an agent.
dependencies:
  - cli-pr-actions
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
  - `ready`: mark a draft PR ready for review (`FR:ready`)
  - `autopilot`: add the Autopilot label, then ask an agent to sweep the PR
  - `sweep`: ask an agent to sweep the PR (`FR:dispatch`)
  - `live`: add or remove the label `Needs: Live test` (`FR:label`)
  - `blocker`, `priority`, `stretch`: add or remove the label `Release: Blocker`, `Release: Priority`, or `Release: Stretch` (`FR:label`)
  - `assist`: ask an agent to move the PR forward (`FR:dispatch`)
  - ~~**FR:set.kinds.focus**~~: [deprecated: FR:set.kinds.autopilot] Host MUST refuse `autopilot` for a PR in a `queue.focus` repo
  - **FR:set.kinds.autopilot** (P2): Host MUST refuse `autopilot` with status 409 and `Autopilot isn't available in this repo.` for a PR whose repo does not have the Autopilot label
    > - @req FR:reactor/queue/groups.autopilot.repo
  - **FR:set.kinds.text** (P3): Host MUST give each kind a one-line description, such as `Done: I did it, refresh the row`
- **FR:set.result** (P1): Host MUST answer an action with a result: `message` (one plain line), and when they apply, `label`, `added`, `request`, and `until`
- **FR:intent** (P1): Host MUST write the intent of each action to a durable journal under `~/.xe/reactor/` before it does anything else, answer at once with `pending` and the intent id, and run the action from the journal
  - **FR:intent.journal** (P1): A local action, a snooze, MUST run before the answer; a request that is no action MUST fail as before with nothing journaled
  - **FR:intent.resume** (P1): At start, Host MUST resume each intent that did not end, and MUST NOT do one twice that an earlier run did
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
  - **FR:pin** (P1): Host MUST pin or unpin a PR on `PUT /api/actions/{key}` with `{kind: 'pin', op: 'add' | 'remove'}` (no `op` means add), at once, with no agent and no GitHub call, and answer `Pinned {repo name} {n}.` or `Unpinned {repo name} {n}.`
    - **FR:pin.keep** (P1): Host MUST keep the pins in `~/.xe/reactor/pins.json`, written in one step so a crash leaves the old file or the new one, for at most 200 PRs, newest first
  - **FR:draft.confirm** (P1): An action that asks an AI session to work on a PR with a draft review of the owner MUST answer 409 with `{message, confirm: 'draft-review'}` that names the risk, and MUST queue it only when the request repeats with `confirm: true`; the page asks the owner to confirm
  - **FR:request-changes** (P1): Host MUST submit a separate Request changes review on `POST /api/actions/{key}` with `{kind: 'request-changes', body?}`, with the owner's own GitHub token, the body the owner confirmed or a default that names the earlier comments as the blocker; the page MUST ask the owner to confirm first, and Host MUST NOT hold the PR
  - **FR:ready** (P1): Host MUST mark a draft PR ready for review on `PUT /api/actions/{key}` with `{kind: 'ready'}`, with the owner's own GitHub token and no agent, answer `Marked {repo name} {n} ready for review.`, and read the PR again so the board moves it. It MUST refuse with 409 when the PR is not a draft, and with 403 and GitHub's plain reason when the owner cannot edit the PR. The page offers it only on a draft PR. Only an owner click starts it: no agent, no Auto-sweep run, and no queued request can
  - **FR:ready.history** (P1): Host MUST write one History entry for each `ready`, done or failed with its cause
- **FR:assign** (P1): Host MUST set whose turn a PR is on `PUT /api/actions/{key}` with `{kind: 'assign-me'}`, `{kind: 'hand-off', assignee}`, or `{kind: 'assign-back'}`, with one write to GitHub with the owner's own token and one History entry; a hand-off MUST also let Reactor go of the PR (`FR:sweep-driver/release`) and mark it handed off, and assign-me on a bot PR that GitHub will not assign MUST keep the local mark of `FR:queue/rows.adopted` and say so
  - **FR:assign.pick** (P2): Host MUST answer `GET /api/collaborators?repo=` with the people who can be assigned in the repo, for the hand-off picker
  - **FR:assign.fork** (P1): Host MUST refuse `assign-me` and `hand-off` on a PR whose branch is in a fork with 403 and a plain reason, and write nothing, since Reactor cannot push to a fork
  - **FR:autopilot.ready** (P1): The owner's Autopilot action MUST take a draft PR out of draft first (the `ready` path, the owner's token, GraphQL) and then add the Autopilot label, because a draft never merges; a PR that is no draft (409) skips the first step, a refusal such as no right to edit (403) MUST stop the action with its reason and add no label, and the result `{ready: true}` and one History entry cover both steps; an agent and Auto-sweep never add the label or mark a PR ready
  - **FR:approve.review.own** (P2): Host MUST refuse with GitHub's plain reason when the owner cannot approve the PR, such as their own PR
- **FR:approve.nomerge** (P1): Host MUST NOT merge, close, take a PR out of draft, or comment on a PR as part of an approval; `FR:ready` is its own action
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
- **FR:snooze.group** (P1): The queue MUST place a snoozed PR in the Snoozed group under Paused (`FR:reactor/queue/groups.snoozed`)

### FR:dispatch: Ask an agent

Project Maintainer needs to hand a step to an agent with one click so that each kind of repo runs the right command.

- **FR:dispatch.record** (P1): Host MUST record each agent step as a request with `id`, `key`, `kind`, `repoClass`, `command`, `status`, and `at`, in a file in `.xe/reactor` of the user's home folder
  - **FR:dispatch.record.once** (P2): Host MUST keep one open request per PR and kind, so a second click does not queue it twice
  - **FR:dispatch.record.atomic** (P2): Host MUST write the file atomically
- **FR:dispatch.command** (P1): Host MUST name the command of a `review` or `sweep` request by the repo's class
  - **FR:dispatch.command.catalyst** (P1): A Catalyst repo (one with `.xe/config/catalyst.json`) MUST default to `/catalyst:pr-review {pr}` and `/catalyst:pr-sweep {pr}`
  - **FR:dispatch.command.catalyst.fixed** (P2): A Catalyst repo's commands MUST stay fixed: no setting changes them
  - ~~**FR:dispatch.command.other**~~: [deprecated: FR:dispatch.command.repo] Any other repo MUST default to `/pr-review {pr}` for review, and `/pr-update {pr}` then `/pr-review {pr}` for sweep
  - ~~**FR:dispatch.command.setting**~~: [deprecated: FR:dispatch.command.repo] The owner MUST be able to set the command of each class and kind with the keys `queue.cmd.review.catalyst`, `queue.cmd.sweep.catalyst`, `queue.cmd.review.other`, and `queue.cmd.sweep.other`
  - **FR:dispatch.command.repo** (P1): The owner MUST be able to set a Sweep, Review, and Update command for each repo that is not a Catalyst repo, saved as JSON text in the key `queue.repo-commands`
    - `{pr}` stands for the PR number and `{repo}` for `owner/repo`
  - **FR:dispatch.command.sweep** (P1): With no Sweep command for the repo, a sweep MUST run the Update command on a PR the signed-in owner authored and the Review command on any other PR
  - **FR:dispatch.command.fallback** (P1): With no Review or Update command for the repo, the command MUST be the bundled generic guidance, copied word for word from the owner's own PR sweep worker for a non-Catalyst repo; the data MUST name its source and each change made to it, and Reactor MUST NOT read it from any path at run time
- **FR:dispatch.assist** (P2): An `assist` request MUST carry no command; the agent that takes it decides what the PR needs

### FR:comment: Leave an instruction on a PR

Project Maintainer needs to leave a note on a PR so that AI acts on it as an instruction.

- **FR:comment.@http** (P1): Interface: `PUT` and `DELETE` on `/api/comments/{owner}/{repo}/{number}`
- **FR:comment.input** (P1): Comment (@req FR:reactor/queue/$pr-comment) — one per PR
- **FR:comment.coexist** (P2): Host MUST keep a comment and a saved action on one PR together
- **FR:comment.pending** (P1): Host MUST report a PR with a comment as having an action pending
  > - @req FR:reactor/queue/groups.pending
- **FR:comment.edit** (P2): Host MUST replace the comment on a second `PUT` and remove it on `DELETE`
- **FR:comment.instruction** (P1): AI MUST treat the comment text as an instruction and clear it when done
  > - @req FR:cli-pr-actions/run.gate

## Data Model

- **FR:$dispatch-request** (P1): **`DispatchRequest`** — One step an agent is to do.
  - `id` (string) — Unique
  - `key` (string) — `owner/repo#n`
  - `kind` (string) — `review`, `sweep`, or `assist`
  - `repoClass` (string) — `catalyst` or `other`
  - `command` (string, optional) — The command with `{pr}` and `{repo}` filled in
  - `runIn` (string, optional) — `local` or `cloud`: where this one request runs, over the setting (@req FR:reactor/sweep-driver/cloud.local)
  - `status` (string) — `queued`, `claimed`, `done`, `failed`, or `cancelled`
  - `at` (string) — Record time, ISO 8601

## Architecture Constraints

- Host MUST do GitHub writes only through one module that offers `approve` and `setLabel`, so no route calls another endpoint
  > - @req FR:reactor/queue-feed/private.write

## External Dependencies

None
