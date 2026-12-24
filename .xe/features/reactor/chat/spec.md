---
id: reactor/chat
title: Reactor Chat
description: In-app chats that match the Claude Desktop Code tab: one for each PR, one for Reactor, and one for each repo session they start, with only the owner hard rules fixed.
dependencies:
  - reactor/queue
  - reactor/sweep-driver
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor Chat

## Purpose

Let the owner talk to the agent of a PR, and to Reactor itself, without leaving Reactor. The chat matches the Code tab of Claude Desktop: the owner sends a message at any time, sees text, tool calls, and results as they stream, answers permission prompts inline, and resumes the saved session of the PR. The owner hard rules stay fixed.

## Scenarios

### FR:open: Open a chat on a PR

Project Maintainer needs to open a chat with the agent of a PR from the PR itself so that follow-up questions stay in Reactor.

- **FR:open.@http** (P1): Interface: HTTP on the loopback address
  - **FR:open.@http.open** (P1): `POST /api/chat {prNumber, repo}` opens the chat of a PR, and `POST /api/chat {reactor: true}` opens the Reactor chat; both answer `FR:$chat-view`
  - **FR:open.@http.view** (P2): `GET /api/chat/{chatId}` answers the view of an open chat, such as one a chat started
  - **FR:open.@http.desktop** (P2): `POST /api/chat/{chatId}/desktop` opens the session of the chat in Claude Desktop
  - **FR:open.@http.send** (P1): `POST /api/chat/{chatId}/messages {text, attachments?, interruptRun?}` sends one message
  - **FR:open.@http.stream** (P1): `GET /api/chat/{chatId}/events` streams the events of the chat
  - **FR:open.@http.interrupt** (P1): `POST /api/chat/{chatId}/interrupt` stops the turn that goes
  - **FR:open.@http.answer** (P1): `POST /api/chat/{chatId}/permissions/{requestId} {decision}` answers one permission prompt with `allow`, `always`, or `deny`
  - **FR:open.@http.settings** (P2): `POST /api/chat/{chatId}/settings {model?, effort?, plan?}` sets the model, the effort, and plan mode of the chat
- **FR:open.entry** (P1): Page MUST offer `Chat with agent` in the PR strip, the action menu, and the row
  > - @req FR:reactor/sweep-driver/run.session
  - **FR:open.entry.none** (P2): Page MUST say in one plain sentence why a PR has no chat, such as a cloud run, and MUST offer the next action
- **FR:open.session** (P1): Host MUST resume the session of the last local run of the PR, and MUST NOT start a second session while one exists
  - **FR:open.session.fresh** (P1): For a PR with no session, Host MUST start a new session and tell the agent to load the PR with the Catalyst action of a sweep run, with the same startup context
- **FR:open.folder** (P2): Host MUST run the chat in the working folder of that run, and MUST make the worktree of the PR again when the folder is gone
- **FR:open.replace** (P1): Page MUST NOT open Claude Desktop by itself, and MUST offer `Open in Claude Desktop` in the menu of the chat as an explicit choice
- **FR:open.cloud** (P1): Host MUST say that a cloud run has no chat in Reactor, and MUST NOT start one
- **FR:open.out** (P3): Out of scope: several chats at once on one PR, and a chat for a cloud run

### FR:kinds: Chat with the PR, with Reactor, and with a repo session

Project Maintainer needs a chat for one PR, a chat to run Reactor, and a link to each session a chat starts so that every conversation stays in Reactor.

- **FR:kinds.pr** (P1): A PR chat MUST resume the session of that PR with full access under the same rules
- **FR:kinds.reactor** (P1): The Reactor chat MUST keep one session of its own, MUST start in the Reactor folder, and MUST be able to manage PRs, catch problems, and file a Catalyst or Reactor feedback issue
  - **FR:kinds.reactor.approve** (P1): Chat MUST show an approval prompt for each outward write, such as an issue, a comment, or a push
- **FR:kinds.spawn** (P1): A chat MUST be able to start a new session in another repo that Reactor knows, in the folder of that repo
  - **FR:kinds.spawn.link** (P1): Chat MUST link each session it started, and Monitoring MUST list it with the action `Chat`
  - **FR:kinds.spawn.known** (P1): Host MUST refuse a repo that Reactor does not know, and a repo with no folder, in one plain sentence

### FR:parity: Match Claude Desktop

Project Maintainer needs the chat to behave as the Code tab of Claude Desktop so that nothing has to be relearned.

- **FR:parity.send** (P1): Chat MUST take a message at any time, MUST queue it while the agent works, and MUST send it when the turn ends
- **FR:parity.stream** (P1): Chat MUST stream the text of the agent, each tool call with its target, and each tool result, in order
- **FR:parity.permission** (P1): Chat MUST show a permission prompt inline with `Allow`, `Allow always for this session`, and `Deny`, through the SDK `canUseTool`
  - **FR:parity.permission.always** (P1): `Allow always` MUST allow the same tool and target without a prompt for the rest of the chat
- **FR:parity.commands** (P2): Chat MUST pass a slash command or a skill name to the agent, and MUST list the commands the SDK reports
- **FR:parity.settings** (P2): Chat MUST set the model and the effort for each chat, and MUST offer plan mode
- **FR:parity.attach** (P3): Chat MUST attach an image to a message
- **FR:parity.history** (P1): Chat MUST show the earlier messages of the session from its saved transcript, oldest first, each marked as the owner, the agent, or a tool step
  - **FR:parity.history.missing** (P1): Chat MUST say in one plain sentence when the transcript is gone, and MUST start a new session from the PR context
- **FR:parity.interrupt** (P1): Chat MUST stop the turn on request within 2 seconds, MUST keep the partial reply and the session, and MUST end the turn
- **FR:parity.auth** (P1): Host MUST use the Claude sign-in of the owner on the machine, and MUST NOT ask for a key
  - **FR:parity.auth.signedout** (P1): Host MUST show `Sign in to Claude Code` as the next action when the owner is not signed in
- **FR:parity.close** (P1): Closing the chat MUST NOT lose, end, or fork the session, and the next chat on the PR MUST resume it

### FR:guard: Keep the owner hard rules

Project Maintainer needs a chat that never does what the owner forbids, even with an approval, so that talking never widens the risk.

- **FR:guard.deny** (P1): Host MUST refuse each step of the owner hard rules, and the owner MUST NOT be able to allow it
  > - @req FR:reactor/sweep-driver/switch.never.tools
  - **FR:guard.deny.never** (P1): Host MUST refuse to merge a PR, to take a PR out of draft, to add or remove a label such as Autopilot, Ready, or Needs: Review, and to push to the default branch
  - **FR:guard.deny.force** (P1): Host MUST refuse a force push, except one with a lease to the PR's own branch
  - **FR:guard.deny.secret** (P1): Host MUST refuse to read, print, or write a secret
- **FR:guard.hook** (P1): Host MUST check each tool call before the permission prompt with the same check as a sweep run
  > - @req FR:reactor/sweep-driver/switch.never.hook
- **FR:guard.ordinary** (P1): Host MUST leave every other tool to the permission prompt, and MUST NOT apply the sweep allow list or the owner deny list
- **FR:guard.push** (P2): Chat MAY push to the branch of the PR, with a lease, and MUST NOT push to the default branch
- **FR:guard.trailer** (P2): Host MUST tell the agent to end each commit message with the trailer of a sweep run
  > - @req FR:reactor/sweep-driver/run.trailer
- **FR:guard.refused** (P1): Host MUST say in one plain sentence what the guard refused, and MUST keep the chat open

### FR:own: Give the session one writer

Project Maintainer needs the chat and a run never to use the same session at once so that the history stays whole.

- **FR:own.one** (P1): Host MUST let one writer use a session at a time: a run of Reactor, or a chat turn
- **FR:own.busy** (P1): Chat MUST show the session read-only with `Agent is running` and the action of the run while a run uses the session, and MUST still show the history
  - **FR:own.busy.send** (P1): Chat MUST send a message after the run ends, or stop the run and send it when the owner asks
- **FR:own.never** (P1): Host MUST NOT start a run on a PR while a chat turn goes; the run waits as work waits for any hold
- **FR:own.release** (P1): Host MUST free the session when a turn ends, the owner interrupts it, or the chat closes

### FR:tab: Show the chat as a tab of the pane

Project Maintainer needs the chat beside the PR so that the list, the nav, and the PR stay in view.

- **FR:tab.pane** (P1): The pane MUST always show the PR and Chat tabs, and the Server tab when a server exists; it MUST show the PR tab until something asks for Chat, and the Chat tab MUST show the agent of that PR, never Tori, and MUST NOT cover the list or the nav
  - **FR:tab.pane.keep** (P1): The PR page MUST stay where it was while the Chat tab shows; the PR tab shows it again
- **FR:tab.header** (P1): The chat header MUST hold one Open in Claude Desktop icon button with a tooltip, and one Close button that closes the Chat tab; it MUST NOT hold a menu
  - **FR:tab.header.click** (P1): Every control of the header MUST take clicks: the header style MUST mark its buttons and links no-drag so the window drag region never takes them
- **FR:tab.keys** (P1): The message list MUST be one tab stop, so Tab goes from the header to the composer in 3 stops or fewer however many messages exist
  - **FR:tab.keys.feed** (P1): The list MUST be a feed; each message MUST be an article with its position and the count, and focus MUST rove between messages
  - **FR:tab.keys.move** (P1): Up and Down, and J and K, MUST move between messages; Home and End MUST go to the first and the last; Enter and Space MUST expand or collapse the message
  - **FR:tab.keys.enter** (P2): Right Arrow or Enter on a message with controls MUST reach its controls; Esc MUST return to the message, and Esc on the list MUST focus the composer; Cmd or Ctrl with Up in the composer MUST focus the latest message
  - **FR:tab.keys.live** (P2): A new agent message MUST be announced politely, and the focused message MUST show a visible focus style

### FR:composer: Write like Claude Desktop

Project Maintainer needs the composer to work as the Code tab of Claude Desktop does.

- **FR:composer.box** (P1): The composer MUST be one rounded full-width box; Enter MUST send, Shift+Enter MUST add a line, and an icon-only round Send button MUST stay disabled until there is text
  - **FR:composer.stop** (P1): The round button MUST become Stop while the agent works and the box is empty, and MUST stay Send, which queues the message, when the box has text
  - **FR:composer.strip** (P2): A busy run MUST show a strip on the composer that names the action, and an offline agent MUST show a strip that says the first message starts a session; neither MUST be a banner under the feed
  - **FR:composer.slash** (P2): Typing a slash MUST open a list of the commands above the composer that the arrow keys, Enter, and Tab use
- **FR:composer.menu** (P1): A Plus menu at the left MUST offer Add files or photos, Add folder, Slash commands, Plugins, and Permission mode with Plan; the composer MUST NOT show a separate Attach button or Plan toggle
- **FR:composer.model** (P1): The model and the effort MUST be selects in the bottom row of the composer, with the list and the words of Settings, and Default MUST show the value it uses as Default (value)
  - **FR:composer.default** (P2): Host MUST give the model and the effort of the Claude settings of the user as the default values of the view

### FR:read: Read long chats easily

Project Maintainer needs a long chat to stay readable.

- **FR:read.markdown** (P1): Agent messages MUST render headings, lists, tables, and code blocks, and a code block MUST have a Copy button
- **FR:read.collapse** (P1): A message of more than 12 lines, and every prompt sent by automation, MUST collapse to its first lines with Show more; a tool call MUST be one collapsed line with its output folded
- **FR:read.look** (P1): Chat MUST give each voice its own lane: the owner as a flat brand-tint bubble at the end; automation as a quiet card with its mark, its name, and its command; the agent as flat text beside a 24px avatar; and Tori with the Reactor logo on a brand gradient
  - **FR:read.look.group** (P2): Chat MUST show the avatar and the name once for a run of messages by one sender
  - **FR:read.look.theme** (P2): Chat MUST read in light, dark, and forced colors, and MUST NOT use color as the only signal
- **FR:read.steps** (P1): A tool step MUST be one row with an icon for its kind, a verb, and its target; three or more steps in a row MUST fold into one row that names the count
- **FR:read.code** (P2): A code block MUST show its language and a Copy button that says Copied for a moment, and MUST fold a block of more than 20 lines to 12 with Show all
- **FR:think** (P1): While the agent works, Chat MUST show in the agent lane a label that names the step with a moving highlight, then a caret after the streamed text, with no dots
  - **FR:think.still** (P1): Under reduced motion, the label MUST be still and the caret MUST be solid
  - **FR:think.status** (P2): Chat MUST announce once that the agent is thinking, and the finished message, in one polite status region outside the feed; the feed MUST NOT be a live region
- **FR:read.layout** (P2): Messages MUST use compact spacing and a width cap; the list MUST keep the bottom in view while new text arrives, and MUST show Jump to latest when the owner scrolled up

### FR:who: Name who wrote each message

Project Maintainer needs to tell what they typed from what automation sent.

- **FR:who.owner** (P1): Chat MUST name You only for a message the owner typed
- **FR:who.automation** (P1): Chat MUST name Reactor or Catalyst, with its icon, for a prompt that Reactor or Catalyst sent, found from the message origin, its command and skill markers, or its run kind
- **FR:who.agents** (P2): Chat MUST name the AI that wrote a prompt, with its icon, for Claude, Gemini, Copilot, and Codex, and a generic robot icon for any other agent

### FR:tori: Talk to Tori, the agent of Reactor

Project Maintainer needs one agent that knows Reactor and every PR, apart from the agent of each PR.

- **FR:tori.agent** (P1): Reactor MUST name its manager agent Tori, and every label for it MUST say Chat with Tori; Tori MUST know Reactor, its state, and all PRs, and MUST NOT be the agent of one PR
- **FR:tori.panel** (P1): Chat with Tori MUST open in a panel of its own with no PR and Chat split and no PR pane, and MUST be reachable from the left nav, Settings, Monitoring, and the top bar when the left nav is hidden
- **FR:tori.about** (P2): The PR chat MUST offer Ask Tori about this chat, which opens Tori with the chat named in the message box
- **FR:tori.look** (P2): Tori MUST show the Reactor logo as its avatar

### FR:presence: Show whether the agent is there

Project Maintainer needs to see, as in Slack or Teams, whether an agent is working, available, or offline.

- **FR:presence.states** (P1): Host MUST give a PR agent one of three states: working while a run or a turn goes, available while a session exists to resume, and offline when none exists
  - **FR:presence.states.http** (P2): Host MUST answer the state of a PR agent without opening the chat
- **FR:presence.show** (P1): Page MUST show the state as a dot and a label in the chat header, and MUST offer the same dot and label with a Talk to the agent button for a card
  - **FR:presence.show.offline** (P2): The first message to an offline agent MUST start a session from the PR context through the Catalyst startup actions

### FR:states: Say what state the chat is in

Project Maintainer needs every state of the chat to look finished.

- **FR:states.loading** (P1): Chat MUST show a skeleton with the geometry of the feed while it opens, and no spinner
- **FR:states.empty** (P1): Chat MUST show a centered empty state with the avatar, a title, and up to three suggestions that fill the box and do not send; an offline agent MUST say that no session exists yet
- **FR:states.signedout** (P2): Chat MUST replace the feed with a Sign in action when Claude Code is signed out, and MUST disable the composer
- **FR:states.errors** (P1): Chat MUST show an error as a row in the feed where it happened, with one action, and MUST keep the text that failed to send
- **FR:head.presence** (P1): The header MUST show the avatar with a presence badge, the agent name with the PR number, and a presence label that names the step while the agent works

### FR:work: Count chat work like other AI work

Project Maintainer needs chat work to show in Monitoring and History so that nothing hides.

- **FR:work.count** (P1): Host MUST show a chat as an AI session in Monitoring and in the capacity ring, as `Chat`, and MUST count it toward the cap of Reactor on parallel AI runs
  > - @req FR:reactor/sweep-driver/governor.sessions
  - **FR:work.count.over** (P1): Host MUST start a chat at once even when the cap is full, MUST start no automated run while the count is at or over the cap, and MUST keep the slot of the chat so the count settles back to the cap as automated runs end
- **FR:work.wip** (P1): Host MUST own the WIP label while a chat turn changes the PR, and MUST remove it when the turn ends only if Reactor added it
  > - @req FR:reactor/sweep-driver/wip
  - **FR:work.wip.read** (P2): Host MUST NOT add the label for a turn that only reads
- **FR:work.history** (P1): Host MUST add one History note for each turn that changed the PR, with a one-line summary and the commits it made
  > - @req FR:reactor/sweep-driver/$note
- **FR:work.monitor** (P2): Monitoring MUST list a chat turn that goes, with the PR and the action `Chat`

### FR:errors: Say what went wrong and what to do

Project Maintainer needs plain errors with a next action so that no failure is a dead end.

- **FR:errors.plain** (P1): Chat MUST show each error as one plain sentence with one next action, and MUST NOT show a stack or a raw SDK message
- **FR:errors.next** (P1): The next action MUST be one of `Try again`, `Sign in to Claude Code`, `Wait for the run`, or `Open monitoring`
- **FR:errors.keep** (P1): Host MUST keep the session and the history after an error

## Non-functional Requirements

- **NFR:parity** (P1): Chat MUST behave the same on macOS and Windows
- **NFR:first-token** (P3): Host SHOULD show the first streamed text within 3 seconds of a send when the machine has capacity
- **NFR:local** (P1): Host MUST serve the chat on the loopback address only

## Data Model

- **FR:$chat-view** (P2): **Chat View** — What the page shows for one chat.
  - `chatId` (string)
  - `kind` (string) — `pr`, `reactor`, or `repo`
  - `prNumber` (number?)
  - `state` (string) — `idle`, `busy`, `turn`, or `error`
  - `busyBy` (object?) — the run and its action while `state` is `busy`
  - `messages` (object[]) — the history, oldest first
  - `pending` (object[]) — open permission prompts
  - `queued` (string[]) — messages that wait for the turn to end
  - `model`, `effort`, `plan` — the settings of the chat
  - `commands` (string[]) — slash commands and skills
  - `spawned` (object[]) — the sessions this chat started, each with its chat id and repo
  - `canDesktop` (boolean) — whether the session can open in Claude Desktop
  - `error` (object?) — the plain sentence and the next action

## Architecture Constraints

- Host MUST build the chat on the Claude Agent SDK and resume the saved session by id; it MUST NOT use another protocol
- Host MUST route each permission request of the SDK to the page and MUST keep the hard rules ahead of the owner's answer
- Host MUST keep chat code behind injected edges, so no test starts a real agent

## External Dependencies

- `@anthropic-ai/claude-agent-sdk` — runs and resumes the agent session
