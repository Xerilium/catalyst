---
id: reactor/releases
title: Reactor Release Leads
description: Groups a milestone, its PRs, and the agents that drive it into one release the owner can publish and talk to.
dependencies:
  - reactor/chat
  - reactor/focus
  - reactor/queue
  - reactor/queue-feed
  - reactor/sweep-driver
  - reactor/tori
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor Release Leads

## Purpose

Let the owner run several releases from Reactor: see each release by what waits on whom, mark the one to publish, and talk to its agents without switching windows. A release is a milestone of a repo or collection, a publish state, its PRs, and the agents that cover it. The agents run the release work; Reactor surfaces only what needs the owner.

## Scenarios

### FR:view: See a release by next action

Project Maintainer needs to see one release by the groups the board already has so that they know what is left and who must move.

- **FR:view.@page** (P1): Interface: a `Release` filter in the board filter that selects a release by milestone name
  > - @req FR:reactor/queue/rows.milestone
  - **FR:view.@page.scope** (P1): The filter MUST select the PRs of that milestone in every repo of the collection
- **FR:view.lean** (P1): Page MUST show only the release name, due date, publish state, and Focus action above the board groups, and MUST NOT repeat the group counts or the PR list
- **FR:view.due** (P1): Page MUST show the due date of the milestone and the days left, and mark a past due date
- **FR:view.chip** (P1): Page MUST omit the milestone chip from PR rows, since every row shares the release
- **FR:view.all** (P2): Page MUST list every release of the selection with its counts, due date, and publish state, one line each

### FR:publish: Mark a release to publish

Project Maintainer needs to say that it is time to publish a release so that its work goes first.

- **FR:publish.state** (P1): Page MUST give each release a publish state of `Planned` or `Publishing`, with `Planned` as the default
  - **FR:publish.state.set** (P1): The owner MUST be able to change the state from the release view
  - **FR:publish.state.store** (P1): Host MUST save the state in the page state
    > - @req FR:reactor/queue-feed/fresh.@http.state
- **FR:publish.boost** (P1): Host MUST rank the PRs of a Publishing release, and their validation checks and agent work, ahead of other work of the same urgency tier
  > - @req FR:reactor/sweep-driver/run.order.urgency
  - **FR:publish.boost.reason** (P1): The queue item of a boosted PR MUST carry `nextReason` `publishing` when no stronger reason holds
  - **FR:publish.boost.starve** (P1): The boost MUST NOT pass work that waited past the starvation limit
    > - @req FR:reactor/sweep-driver/run.order.starve
  - **FR:publish.boost.balance** (P1): The boost MUST keep the ratio of updates to reviews
    > - @req FR:reactor/sweep-driver/run.order.balance
  - **FR:publish.boost.blocker** (P1): The boost MUST NOT rank a PR above a Release: Blocker PR of another release
- **FR:publish.show** (P1): Page MUST name each Publishing release in the board header
- **FR:publish.hook** (P2): Host MAY read the prep PR and the release PR of a release from labels or names when a release process defines them, and MUST work with none
- **FR:publish.out** (P3): Out of scope: issues, which Reactor does not track

### FR:agents: Know the agents of the owner

Project Maintainer needs one list of their agent sessions with a role and a scope each so that Reactor reaches the right agent.

- **FR:agents.list** (P1): Settings MUST show an `Agents` list of the Claude Desktop sessions found through the supported session tools
  - **FR:agents.list.private** (P1): Host MUST NOT read or edit the private store of Claude Desktop
  - **FR:agents.list.row** (P1): Each row MUST show the title, the folder name, the role, the scope, and the last activity
- **FR:agents.role** (P1): Host MUST classify each session by title pattern into a role: Chief of Staff, CIO, CTO, architect, lead, manager, release manager, or release-named such as `v16`
  - **FR:agents.role.fix** (P1): The owner MUST be able to change the role of a session
  - **FR:agents.role.store** (P1): Host MUST save the changed role in the page state
- **FR:agents.scope** (P1): The owner MUST be able to give an agent one or more scopes, each a collection, a repo, or a release
  - **FR:agents.scope.many** (P1): Page MUST allow several agents on one scope, such as a lead, a release manager, and a release agent on one repo
- **FR:agents.@http** (P1): Host MUST serve the list at `GET /api/agents?scope=`, a role or scope change at `PUT /api/agents/:id`, a status at `GET /api/agents/:id/status`, a send at `POST /api/agents/:id/send`, and the unread count at `GET /api/agents/unread` and `POST /api/agents/read`
- **FR:agents.bridge** (P1): Host MUST reach the session tools through one short headless run for each call, limited to the session tools, with only the Claude Code variables of its environment and no GitHub, registry, or Anthropic key, and MUST cache the list for 60 seconds, stop at 120 calls an hour, and pause for 10 minutes after 3 failed calls
  - **FR:agents.bridge.state** (P1): `GET /api/agents` MUST answer `bridge: {available, reason?}`, found from the environment with no AI call, so that Page says `Open Reactor from Claude Desktop to list its sessions` only when the bridge is truly unavailable
  - **FR:agents.bridge.setting** (P2): The owner MAY turn the bridge off with `agents.desktopBridge`; it is on by default when Claude Desktop started Reactor
- **FR:agents.presence** (P1): Host MUST map the Desktop state to presence: `working` is working, `needs_input` is available with `needsInput`, `unread` and `idle` are available, and a session that is not live is offline
- **FR:agents.scope.auto** (P2): Host MUST link a session to the repo of its folder when the folder is a clone, and carry its PR number
- **FR:agents.stale** (P1): Page MUST mark an agent `Session gone` when its session no longer exists
- **FR:agents.private** (P1): Host MUST keep the transcript of a session out of the logs, the queue, and the page state

### FR:engage: Talk to an agent from Reactor

Project Maintainer needs to open and continue a conversation with an agent in the chat pane so that they stop switching windows.

- **FR:engage.open** (P1): Page MUST offer `Chat with agent` on a release and on a repo or collection for each agent in scope, and MUST ask which one when there is more than one
  > - @req FR:reactor/chat/open.@http.open
- **FR:engage.direct** (P1): Chat MUST send each message to the agent itself through the supported session tools, and MUST NOT route it through Tori
  > - @req FR:reactor/chat/own
  - **FR:engage.direct.tori** (P2): Tori MAY route or summarize a message only when the owner asks her
- **FR:engage.status** (P1): Chat MUST show the latest report or status of the agent, and its presence
  > - @req FR:reactor/chat/presence
- **FR:engage.desktop** (P1): Chat MUST offer `Open in Claude Desktop` for the session as an explicit choice; Host MUST open only the deep link the session tools give, and only when it starts with `claude://claude.ai/epitaxy/local_`
  > - @req FR:reactor/chat/open.@http.desktop
- **FR:engage.busy** (P1): Chat MUST queue a message while the agent works until the turn ends
  > - @req FR:reactor/chat/parity.send
- **FR:engage.mode** (P1): Chat MUST show the permission mode of the target session when the session tools report it, which they do only for a session Reactor started, and `unknown` for any other, never a guess
  - **FR:engage.mode.never** (P1): Reactor MUST NOT change the permission mode of another session
- **FR:engage.held** (P1): Host MUST detect a message that the target holds for approval from the list state `needs_input` after a send, and MUST NOT read a transcript for it
  - **FR:engage.held.say** (P1): Page MUST show a held message as a notice, `Lead is waiting for approval to read your message`, with `Open in Claude Desktop`
  - **FR:engage.held.card** (P2): Focus MUST show a held message as a card
    > - @req FR:reactor/focus/queue.set
- **FR:engage.calm** (P1): Reactor MUST NOT send a message to an agent unless the owner asked for it

### FR:focus: Focus on a release

Project Maintainer needs to walk what a release needs from them in one pass so that the agents keep the release work and the owner sees only their part.

- **FR:focus.button** (P1): The release view MUST show `Focus (n)`, and the walkthrough MUST hold the PR cards of the release and the blockers of its agents
  > - @req FR:reactor/focus/enter.button
  - **FR:focus.button.publishing** (P1): For a Publishing release, the view MUST show `Focus release` as a quiet primary action
- **FR:focus.cards** (P2): Focus MUST show a `blocked on you` question of an agent as a decision card, and a report of an agent that needs review as a review card
  - **FR:focus.cards.answer** (P2): The owner MUST be able to answer an agent card in place
  - **FR:focus.cards.order** (P2): Focus MUST order agent cards with PR cards by the same tier and effort
    > - @req FR:reactor/focus/order.score
  - **FR:focus.cards.calm** (P2): Focus MUST NOT change an agent card while the owner works on it
    > - @req FR:reactor/focus/queue.live.calm

### FR:attention: Know when an agent needs me

Project Maintainer needs one count of unread agent messages so that they see what needs them at a glance.

- **FR:attention.badge** (P1): Page MUST show a badge on the Chat icon with the count of unread agent messages
  > - @req FR:reactor/chat/tori
  - **FR:attention.badge.level** (P1): Each message MUST carry an importance of `needs you` or `FYI`, and the badge MUST use the accent color when any needs you, else a muted color
  - **FR:attention.badge.one** (P1): The badge MUST include the unread messages of Tori in the same count
- **FR:attention.triage** (P2): Tori MAY triage the unread messages into the two levels when the owner lets her

### FR:start: Start an agent for a release

Project Maintainer needs to start a release agent with one action so that every one starts with the same context.

- **FR:start.action** (P2): Host MUST start the agent as a new session that loads the release with the Catalyst actions, with the same startup context for every agent
  > - @req FR:reactor/chat/open.session.fresh
- **FR:start.link** (P2): Host MUST add the new session to the Agents list with the scope of the release
- **FR:start.limit** (P2): Host MUST NOT start an agent while the active sessions equal or exceed the session limit
  > - @req FR:reactor/sweep-driver/governor.sessions
- **FR:start.confirm** (P2): Page MUST ask the owner to confirm before it starts an agent

### FR:cloud: Reach agents in the cloud

Project Maintainer needs to reach an agent that runs in the cloud so that location does not matter.

- **FR:cloud.list** (P3): Settings MUST list a cloud agent with its status and report
- **FR:cloud.chat** (P3): Chat MUST send a message to a cloud agent through the supported tools

## Non-goals

- Reactor does not edit milestones, labels, or due dates in this feature.
- Reactor does not run the agent; the agent stays a Claude session of the owner.
- Reactor does not merge for a release; Autopilot stays the only way a PR merges.

## Risks

- A transcript can hold private code; Reactor reads it only through supported tools and keeps it out of logs and state.
- An agent counts against the session limit; a start can fail while sessions run.
- A title pattern can misclassify a session; the owner fixes the role.
- A session can be deleted; the stale mark shows it.

## Data Model

- `release` — milestone name, collection or repo, and publish state; kept in the page state
- `agent` — session id, role, and scopes; kept in `agents.json` beside the page state, so a page save never drops them

## Architecture Constraints

- Reactor reads and writes agent sessions only through the supported session tools.
- Limit: the session tools exist only in sessions Claude Desktop starts, until a supported standalone route exists. A plain `claude -p` that Reactor starts has none, so a Reactor opened outside Desktop shows an empty Agents list with the hint `Open Reactor from Claude Desktop to list its sessions.`

## External Dependencies

- Claude Desktop session tools — list, read, events, and send for a session
