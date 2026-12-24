---
id: reactor/releases
title: Reactor Release Leads
description: Groups a milestone, its PRs, and its lead agent sessions into one release the owner can rank and talk to.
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

Let the owner run several releases from Reactor: see each release by what is left and who must act, put one in focus, and talk to its lead agents without switching windows. A release is a milestone of a repo or collection, its PRs, and the lead sessions linked to it.

## Scenarios

### FR:view: See a release by next action

Project Maintainer needs to see one release as progress by next action so that they know what is left and who must move.

- **FR:view.@page** (P1): Interface: a `Release` filter in the board filter that selects a release by milestone name
  > - @req FR:reactor/queue/rows.milestone
  - **FR:view.@page.scope** (P1): The filter MUST select the PRs of that milestone in every repo of the collection
- **FR:view.progress** (P1): Page MUST show the release as a bar split into done, needs you, waiting on agents, and blocked, with the count of each
  - **FR:view.progress.blocked** (P1): Page MUST count a PR as blocked when it carries a blocker that no owner or agent action clears
- **FR:view.order** (P1): Page MUST list the PRs of a release with Release: Blocker first, then Release: Priority, then the rest
- **FR:view.due** (P1): Page MUST show the due date of the milestone and the days left, and mark a past due date
- **FR:view.left** (P1): Page MUST show the open PRs of the release with the next action of each
- **FR:view.all** (P2): Page MUST list every release of the selection with its bar, due date, and links, one line each

### FR:link: Link a lead session to a release

Project Maintainer needs to tell Reactor which Claude Desktop sessions lead a release so that Reactor reaches them.

- **FR:link.pick** (P1): Page MUST let the owner link one or more sessions to a release from a list of existing sessions
  - **FR:link.pick.list** (P1): Host MUST build the list through the session tools Reactor already supports, and MUST NOT read or edit the private store of Claude Desktop
    > - @req FR:reactor/tori/rows
  - **FR:link.pick.title** (P1): The list MUST show the title, the folder name, and the last activity of each session
- **FR:link.store** (P1): Host MUST save each link as `{release, sessionId}` in the page state of the owner
  > - @req FR:reactor/queue-feed/fresh.@http.state
- **FR:link.unlink** (P1): Page MUST let the owner remove a link without any change to the session
- **FR:link.stale** (P1): Page MUST mark a link `Session gone` when its session no longer exists
- **FR:link.private** (P1): Host MUST keep the transcript of a linked session out of the logs, the queue, and the page state

### FR:engage: Talk to the lead from Reactor

Project Maintainer needs to open and continue a conversation with the lead of a release in the chat pane so that they stop switching windows.

- **FR:engage.open** (P1): Page MUST offer `Chat with lead` on a release that has a linked session
  > - @req FR:reactor/chat/open.@http.open
  - **FR:engage.open.pick** (P1): Page MUST ask which lead to open when a release has more than one
- **FR:engage.send** (P1): Chat MUST send a message to the lead through the supported session tools only
  > - @req FR:reactor/chat/own
- **FR:engage.status** (P1): Chat MUST show the latest report or status of the lead, and its presence, as the chat does for a PR agent
  > - @req FR:reactor/chat/presence
- **FR:engage.desktop** (P1): Chat MUST offer `Open in Claude Desktop` for the lead session as an explicit choice
  > - @req FR:reactor/chat/open.@http.desktop
- **FR:engage.busy** (P1): Chat MUST queue a message while the lead works until the turn ends
  > - @req FR:reactor/chat/parity.send

### FR:focus: Put one release in focus

Project Maintainer needs to pick the release that matters now so that its PRs go first in the worklist.

- **FR:focus.set** (P1): Page MUST let the owner select one release as `In focus`, one at a time
  - **FR:focus.set.clear** (P1): Page MUST let the owner clear the focus with one click
- **FR:focus.boost** (P1): Host MUST put the PRs of the release in focus ahead of other PRs of the same urgency tier in the worklist
  > - @req FR:reactor/sweep-driver/run.order.urgency
- **FR:focus.starve** (P1): The boost MUST NOT pass a PR that waited past the starvation limit
  > - @req FR:reactor/sweep-driver/run.order.starve
- **FR:focus.balance** (P1): The boost MUST keep the ratio of updates to reviews
  > - @req FR:reactor/sweep-driver/run.order.balance
- **FR:focus.blocker** (P1): The boost MUST NOT rank a PR of the release above a Release: Blocker PR of another release
- **FR:focus.show** (P1): Page MUST name the release in focus in the board header

### FR:cards: One calm queue across PRs and leads

Project Maintainer needs the questions of a lead to appear with the PRs that wait on them so that one queue holds every ask.

- **FR:cards.blocked** (P2): Focus MUST show a `blocked on you` question of a lead as a decision card
  > - @req FR:reactor/focus/queue.set
- **FR:cards.report** (P2): Focus MUST show a report of a lead that needs review as a review card
- **FR:cards.answer** (P2): The owner MUST be able to answer a lead card in place
- **FR:cards.order** (P2): Focus MUST order lead cards by the tier and effort of the release, as it orders PR cards
  > - @req FR:reactor/focus/order.score
- **FR:cards.calm** (P2): Focus MUST NOT change a lead card while the owner works on it
  > - @req FR:reactor/focus/queue.live.calm

### FR:start: Start a lead from Reactor

Project Maintainer needs to start a lead for a release with one action so that every lead starts with the same context.

- **FR:start.action** (P2): Host MUST start a lead as a new session that loads the release with the Catalyst actions, with the same startup context for every lead
  > - @req FR:reactor/chat/open.session.fresh
- **FR:start.link** (P2): Host MUST link the new session to the release at once
- **FR:start.limit** (P2): Host MUST NOT start a lead while the active sessions equal or exceed the session limit
  > - @req FR:reactor/sweep-driver/governor.sessions
- **FR:start.confirm** (P2): Page MUST ask the owner to confirm before it starts a lead

### FR:cloud: Reach leads in the cloud

Project Maintainer needs to reach a lead that runs in the cloud so that location does not matter.

- **FR:cloud.link** (P3): Page MUST link and show a lead that runs in the cloud, with its status and report
- **FR:cloud.chat** (P3): Chat MUST send a message to a cloud lead through the supported tools

## Non-goals

- Reactor does not edit milestones, labels, or due dates in this feature.
- Reactor does not run the lead; the lead stays a Claude session of the owner.
- Reactor does not merge for a release; Autopilot stays the only way a PR merges.

## Risks

- A transcript can hold private code; Reactor reads it only through supported tools and keeps it out of logs and state.
- A lead counts against the session limit; a start can fail while sessions run.
- A link can point to a session that was deleted or archived; the stale mark shows it.

## Non-functional Requirements

- **NFR:calm** (P1): Reactor MUST NOT send a message to a lead unless the owner asked for it

## Data Model

- `release` — milestone name, collection or repo, and linked `sessionId` values; kept in the page state

## Architecture Constraints

- Reactor reads and writes lead sessions only through the supported session tools.

## External Dependencies

- Claude Desktop session tools — list, read, and send for a session
