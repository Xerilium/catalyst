---
id: reactor/chat
title: Reactor Chat
description: "In-app chats that match the Claude Desktop Code tab: one for each PR, one for Reactor, and one for each repo session they start, with only the owner hard rules fixed."
dependencies:
  - reactor/sweep-driver
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor Chat

## Purpose

Let the owner talk to the agent of a PR, and to Reactor itself, without leaving Reactor. The chat matches the Code tab of Claude Desktop: the owner sends a message at any time, sees text, tool calls, and results as they stream, and resumes the saved session of the PR. The owner hard rules stay fixed.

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
  - ~~**FR:open.@http.answer**~~: [deprecated: NFR:no-prompt] `POST /api/chat/{chatId}/permissions/{requestId}` answered a permission prompt; the route no longer exists
  - **FR:open.@http.reset** (P1): `POST /api/chat/{chatId}/reset` clears the history and drops the session, so the next message starts a fresh session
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
- **FR:kinds.reactor** (P1): The Reactor chat MUST keep one session of its own, MUST start in the Reactor folder, and MUST be able to manage PRs, catch problems, and file a Catalyst or Reactor feedback issue in `Xerilium/catalyst`
  - **FR:kinds.reactor.approve** (P1): The Reactor agent MUST ask the owner in a message before each outward write, such as a comment or a push
- **FR:kinds.spawn** (P1): A chat MUST be able to start a new session in another repo that Reactor knows, in the folder of that repo
  - **FR:kinds.spawn.link** (P1): Chat MUST link each session it started, and Monitoring MUST list it with the action `Chat`
  - **FR:kinds.spawn.known** (P1): Host MUST refuse a repo that Reactor does not know, and a repo with no folder, in one plain sentence

### FR:parity: Match Claude Desktop

Project Maintainer needs the chat to behave as the Code tab of Claude Desktop so that nothing has to be relearned.

- **FR:parity.send** (P1): Chat MUST take a message at any time, MUST queue it while the agent works, and MUST send it at the next tool round of the agent, or when the turn ends if the host cannot reach the running turn
  - **FR:send.inject** (P1): A message sent while the agent works MUST reach the same turn at the next step of the agent, between tool rounds, with no wait for the turn to end; a host that cannot reach the running turn sends it when the turn ends
  - **FR:send.batch** (P1): Messages queued together MUST all be delivered together, in the order sent, in one delivery; never one per turn
  - **FR:send.now** (P1): Send now MUST interrupt the step of the agent that runs and deliver the queued message, with the ones queued before it, at once, and the turn MUST go on with the new input; it MUST NOT end the session or change its permission mode, and a message no longer queued MUST answer 409
  - **FR:send.now.outcome** (P0): Send now MUST end in a visible outcome and a log line `chat.send-now`: interrupt the step and deliver when one runs; send as a normal message when nothing runs; drop the row with no error when the message went already; and otherwise answer 409 with the plain reason (edited or taken back, held by a run, between steps, attached session), which the queued row shows inline
  - **FR:send.state** (P1): The queue MUST belong to the chat and survive a reload of the window; a message MUST leave the queue and show as sent in the same view that the host delivers it in
  - **FR:queue.cancel** (P1): A queued message that has not been sent MUST show a Cancel message icon button, reachable by keyboard and by Delete on the focused bubble, that removes it from the queue so it never reaches the session, and MUST return its text to the composer when the composer is empty; a sent message MUST NOT be cancellable, and the same holds in every chat that queues in Reactor
  - **FR:queue.now** (P1): A queued message MUST show `Queued` with Send now and Cancel; Send now MUST ask the host to deliver it at once by interrupting the step that runs, Enter MUST only queue it with no banner, Cmd or Ctrl+Enter on the composer MUST send it now, and delivered messages MUST leave the queue together, in order, in the place they held
  - **FR:composer.dupe** (P1): The composer MUST silently drop, with no note or banner, a send whose text equals the previous send inside `SEND_AGAIN_MS` (3 seconds), MUST ignore Enter auto-repeat, and MUST NOT queue a message equal to the last one still queued, keeping the text in the box each time, and MUST say `Already sent` briefly at the composer for each send it ignores
    - **FR:composer.dupe.clear** (P0): The composer MUST clear its box at once when a message is sent, so a slow host never leaves the text there to be sent again, and MUST put the text back when the send fails
- **FR:ask.question** (P0): When the agent asks the owner a question with the AskUserQuestion tool, Chat MUST show it in the thread as a card with the options of each question, multi-select, and a free-text answer, MUST wait for the owner, and MUST return the real answer to the agent, in the PR chat, the Tori chat, and the chats Reactor started
  - **FR:ask.decline** (P0): Skip, which shows only with more than one question, MUST answer the agent with an explicit decline, never a silent no-answer, and a stopped turn MUST end the question the same way
  - **FR:ask.card.quick** (P1): A chat question that is the only one and takes one answer MUST send on the click of an option, with no Send or Skip button
  - **FR:ask.card.buttons** (P1): An approval of Reactor MUST show as a row of buttons, with the wider yes in the menu of the first one, and no radio, Send, or Skip
  - **FR:ask.card.sender** (P1): A question of Reactor itself, such as an approval, MUST show as a message from Reactor, with its text as markdown and no free-text answer
  - **FR:ask.card** (P1): Chat and Focus MUST show every question that waits on the owner in one shared card: a header with the avatar and name of the agent in the chat, one question at a time under a "Question n of m" line, the question as the heading with its context under it, aligned radio or checkbox rows with their descriptions, "Something else" as a collapsed option that opens a text box, Next or Send, and Skip; an answered question MUST fold into a one-line summary that opens it again, and Send MUST turn on once every question has an answer, with the card naming the ones still open
  - **FR:ask.stop** (P1): Stopping the turn or closing the chat MUST end an open question as declined and remove its card
  - **FR:ask.decision** (P1): A question of an agent that waits for the owner in a PR chat, or in a Tori chat with a PR attached, MUST show as a decision of that PR with the source `chat`, in the shape of `REACTOR-QUESTION` (questions, context, options, free text), so the PR is in Needs decision and Focus; a question with no options MUST take free text; answering in Focus or in the chat MUST deliver the answer once to the waiting tool call, post no comment, and clear the decision in both places; a skip, a stop, the end of the run, and a restart of Reactor MUST clear it; Skip and Dismiss in Focus or on the board MUST decline the question in the chat; and an answer the chat no longer holds MUST show "Already answered or skipped" and read the board again.
  - **FR:tori.context.investigate** (P1): With a PR attached, Tori MUST be able to investigate by reading: the shell reads of `gh` and `git`, a GET or query of the GitHub API with only the resolve of a review thread as a mutation, and reads of the logs, runs, and history of Reactor; the host MUST refuse only a write, merge, label, push, redirect, or nested command, and say what to do instead
  - **FR:activity.feed** (P1): Host MUST expose one activity feed for each PR, from the History, the requests with their trail, the runs, the decisions, and the saved notes, so it persists across restarts and shows with no live session; each event MUST carry `{id, ts, updated, kind, text, state, actor, key}` with one row for each request that updates in place (requested, queued with its reason, started, done, failed, or cancelled), MUST leave out pin and refresh, MUST give a saved note the id of its message in the thread, and MUST be in the chat view as `activity` and at `GET /api/chat/:pr/activity?since=`
    - **FR:activity.feed.chat-turn** (P1): The feed MUST NOT add a run row for a chat turn that runs or ran well, since its messages show it
  - **FR:activity.voice** (P1): Each note MUST say what happened and what came of it, in words a person would use: no internal terms, a repo by its alias, a label name in quotes; a finished run or sweep MUST carry its outcome, and a note that only says Reactor tidied its own state MUST NOT show
  - **FR:activity.place** (P1): One thread holds all the work of a PR; where the place of work changes, the thread MUST show one separator line: the row of a cloud run reads `Cloud run started`, `finished`, or `stopped`, with `Open session`, and the first run on this computer after it has `Continued on this Mac` above it; that run MUST get what stopped the cloud run and the last report as context; Host MUST NOT fetch or invent a cloud transcript, and no message gets a place suffix or icon
  - **FR:activity.detail** (P1): Each activity event MUST carry a one-line `summary` that never repeats the PR number or name, and a `detail` block with only what Reactor recorded: the trigger (Owner, Run now, Autopilot, Tori, Auto-sweep, Brief, or Sweep-driver follow-up), what was asked (the command or the saved action by name), the reason and who ended it, the times and the duration, the outcome line of the run report, and the run and session ids; no row MAY show a bare Action
  - **FR:activity.push** (P1): Host MUST send an `activity` event, with the new `version` and the feed, on the event stream of an open chat of a PR within about a second of any change to the feed of that PR, wherever the action started; the chat view MUST carry `activityVersion`; a burst of changes MUST join into one check, and a PR whose feed did not change MUST get no event
  - **FR:note.deliver** (P1): A note the owner saves for the agent of a PR MUST stay the saved note of the PR; when the PR has a live Reactor chat session, Host MUST also send it into that session through the send path (queued while the agent works), and the chat MUST show it as a message of the owner with the state `saved`, `delivered`, or `seen`; with no live session the note MUST stay saved and ride the next run, and a note the session has MUST NOT start a run of its own
  - **FR:tori.prompts.positive** (P1): A suggested prompt MUST offer a way forward, and MUST NOT ask what is wrong, broken, or stuck in general
- **FR:tori.why** (P1): Tori MUST be told why a PR does not merge when it reads that PR again
  - **FR:tori.act** (P1): Tori, in every context, MUST have action tools that run in the host through the paths of the buttons, so each guard, limit, and History entry applies: `request_sweep`, `request_review`, `assign_to_ai`, `refresh`, `message_agent` (into the Reactor chat of the PR, queued while it works, shown as from Tori), `answer_decision` (only on the click of the owner, `FR:tori.consent`), `resolve_review_threads`, and `start_anyway`; each action MUST write one History row such as `Tori: Requested a sweep on FH API #36` and one line in her chat, and Tori MUST never merge, change a label, mark ready, push to the default branch, change a permission mode, or delete
  - **FR:tori.parity** (P1): Tori MUST have a path for each action of the page, with no exception: pin, snooze, done, sweep, review, assign to the AI, refresh, start anyway, and message the agent run at once through the paths of the buttons; approve and request changes (PRs of others only), Autopilot, Loop, and Loop then Autopilot (PRs of the owner only) are proposals, and so are ready, the four flags, assign to me, hand off, assign back, and a new review request; each runs on the owner's Confirm; a proposal that does not fit the author MUST be refused when it is raised, and each path MUST run through the host guard
  - **FR:tori.sessions** (P1): Each session of Tori MUST carry the name `Catalyst-Reactor-Tori`, one turn MUST be capped at 30 steps and 2 dollars, her calls MUST run one at a time, an open Tori with no turn and no page MUST free her session after 30 minutes, and no chat may change the permission mode or any setting of a session
  - **FR:tori.consent** (P0): A step that needs consent MUST run only on a click of the owner on a card that shows the exact text; no input of an agent counts as consent
  - **FR:tori.propose** (P1): `propose_action` for approve, request changes, a comment as the owner, close, and a setting MUST run nothing: it raises one decision of the PR, with the source `tori`, that names the exact action and text with Confirm and Skip, and Host MUST run it through the normal path only on Confirm, with the History row `Tori proposed, owner confirmed`; merge, labels, ready, push, permission mode, and delete MUST be refused with `Blocked:`
  - **FR:guard.notice** (P1): A step the host refuses MUST reach the page as a message with `blocked: { kind: 'blocked', reason, hint }`, so the page shows it as a Reactor notice
  - **FR:gone.draft** (P2): When a PR leaves the board or its worktree is cleaned, Host MUST send each chat of that PR a `gone` event with the key and the reason, then close the chat, so the page can drop its saved draft
  - **FR:ask.hook** (P1): The rule hook MUST NOT refuse or answer the question tool, and the question MUST wait for the owner in any permission mode; no permission rule changes
  - **FR:ask.external** (P1): A chat of a session that Reactor did not start MUST say in its header bar that it cannot show the questions of that session, never a silent no-answer
- **FR:parity.stream** (P1): Chat MUST stream the text of the agent, each tool call with its target, and each tool result, in order
- ~~**FR:parity.permission**~~: [deprecated: NFR:no-prompt] Chat showed a permission prompt inline; it MUST NOT show one
  - ~~**FR:parity.permission.always**~~: [deprecated: NFR:no-prompt] Allow always no longer exists
- **FR:parity.commands** (P2): Chat MUST pass a slash command or a skill name to the agent, and MUST list the commands the SDK reports
- **FR:parity.settings** (P2): Chat MUST set the model and the effort for each chat, and MUST offer plan mode
  - **FR:parity.settings.style** (P1): Reactor's agents MUST run with the default output style, whatever the owner's setting
- **FR:parity.attach** (P3): Chat MUST attach an image to a message
- **FR:parity.history** (P1): Chat MUST show the earlier messages of the session from its saved transcript, oldest first, each marked as the owner, the agent, or a tool step
  - **FR:parity.history.missing** (P1): Chat MUST say in one plain sentence when the transcript is gone, and MUST start a new session from the PR context
    - **FR:parity.history.all** (P0): The thread of a PR MUST show the saved messages of every local session of that PR, chats and runs, oldest first, each message once by its id, since a resumed or forked session repeats earlier messages; the list of sessions MUST outlive the pruned runs; a new session in the same place MUST add no separator; a message the owner sends MUST continue the newest session; a reset MUST start a new history
- **FR:parity.interrupt** (P1): Chat MUST stop the turn on request within 2 seconds, MUST keep the partial reply and the session, and MUST end the turn
- **FR:parity.auth** (P1): Host MUST use the Claude sign-in of the owner on the machine, and MUST NOT ask for a key
  - **FR:parity.auth.signedout** (P1): Host MUST show `Sign in to Claude Code` as the next action when the owner is not signed in
- **FR:parity.close** (P1): Leaving the chat, or its tab, MUST NOT lose, end, or fork the session or stop a working agent, and the next chat on the PR MUST show the whole transcript of the session, with the sent and the queued messages, and resume it

### FR:guard: Keep the owner hard rules

Project Maintainer needs a chat that never does what the owner forbids, so that talking never widens the risk.

- **FR:guard.deny** (P1): Host MUST refuse each step of the owner hard rules, and nobody MUST be able to allow it
  > - @req FR:reactor/sweep-driver/switch.never.tools
  - **FR:guard.deny.never** (P1): Host MUST refuse to merge a PR, to take a PR out of draft, to add or remove a label such as Autopilot, Ready, or Needs: Review, and to push to the default branch
  - **FR:guard.deny.force** (P1): Host MUST refuse a force push, except one with a lease to the PR's own branch
  - **FR:guard.deny.secret** (P1): Host MUST refuse to read, print, or write a secret
- **FR:guard.hook** (P1): Host MUST check each tool call before it runs with the same check as a sweep run
  > - @req FR:reactor/sweep-driver/switch.never.hook
- **FR:guard.untrusted** (P0): A chat on an untrusted PR MUST run as `FR:reactor/sweep-driver/switch.untrusted` says for its settings, MCP configuration, and package managers
  - **FR:guard.untrusted.tools** (P0): A chat on an untrusted PR MUST run with the permission mode `default` and MUST only read and report: no file change, no started session, and only the read and comment commands of `FR:reactor/sweep-driver/switch.untrusted.tools`
  > - @req FR:reactor/sweep-driver/switch.untrusted
  - **FR:guard.untrusted.tools.talk** (P1): A chat on an untrusted PR MUST be able to list the sessions of the owner and send them a message with no approval
  - **FR:guard.untrusted.tools.draft** (P1): A chat on an untrusted PR MUST be able to change a draft review in every way: add, edit, and delete its comments, and discard it
- **FR:guard.send** (P0): A chat on an untrusted PR MUST show the owner the exact text of a message to another session before it goes
- **FR:relay** (P0): A chat MUST send to another session of the owner through one session that stays on, and MUST get the reply as a new message, also after its turn ended
  - **FR:relay.mode** (P0): Host MUST send each message in a permission mode the other session takes it in, and MUST say so when none does
  - **FR:relay.inert** (P0): The session that relays MUST have no tool but the send, and MUST send only the text the chat wrote
- **FR:guard.override** (P0): Owner MUST be able to allow any refused step of a chat, once or for the rest of that chat, on a card that shows the step, the reason, and that they accept the risk; no agent MAY answer it
  - **FR:guard.override.instead** (P1): A message the owner types while the card waits MUST count as a no and reach the agent
- **FR:guard.ordinary** (P1): Host MUST allow every step that no deny rule refuses, and MUST NOT apply the sweep allow list
- **FR:guard.push** (P2): Chat MAY push to the branch of the PR, with a lease, and MUST NOT push to the default branch
- **FR:guard.trailer** (P2): Host MUST tell the agent to end each commit message with the trailer of a sweep run
  > - @req FR:reactor/sweep-driver/run.trailer
- **FR:guard.refused** (P1): Host MUST say in one plain sentence what the guard refused, and MUST keep the chat open

### FR:reset: Start the session again

- **FR:reset** (P1): Chat MUST offer a reset that clears the history and drops the session, so the next message starts a fresh one; `POST /api/chat/:id/reset` answers the new view

### FR:own: Give the session one writer

Project Maintainer needs the chat and a run never to use the same session at once so that the history stays whole.

- **FR:own.one** (P1): Host MUST let one writer use a session at a time: a run of Reactor, or a chat turn
- **FR:own.busy** (P1): Chat MUST show the session read-only with `Agent is running` and the action of the run while a run uses the session, and MUST still show the history
  - **FR:own.busy.send** (P1): A message sent during a run whose agent takes input MUST reach that run at its next step, and Send now MUST stop its step and deliver at once, the run going on; only a run that takes none (a status update, a merge step, a cloud run, or a message with images) keeps it Queued, saying why in plain words, and Send MUST NOT stop a run
- **FR:own.never** (P1): Host MUST NOT start a run on a PR while a chat turn goes; the run waits as work waits for any hold
- **FR:own.release** (P1): Host MUST free the session when a turn ends, the owner interrupts it, or the chat closes

### FR:tab: Show the chat as a tab of the pane

Project Maintainer needs the chat beside the PR so that the list, the nav, and the PR stay in view.

- **FR:tab.pane** (P1): The pane MUST always show the PR and Chat tabs, and the Server tab when a server exists; it MUST show the PR tab until something asks for Chat, and the Chat tab MUST show the agent of that PR, never Tori, and MUST NOT cover the list or the nav
  - **FR:tab.pane.keep** (P1): The PR page MUST stay where it was while the Chat tab shows; the PR tab shows it again
  - **FR:tab.pr.top** (P1): The PR top bar of the pane MUST stay visible while the Chat tab shows; only the browser and its address bar MUST swap to the chat and its header, and the chat header MUST sit in the place and at the height of the address bar, with icons of the same size
  - **FR:tab.toggle** (P2): The PR, Chat, and Server toggle MUST follow the command bar height rules, with no segment taller than 32px
  - **FR:tab.landing** (P1): Opening or switching to another PR MUST show the PR tab, even when the pane showed Chat or Server for the previous PR; Chat or Server MUST show only when the entry point asks for it, such as a Chat command or a Server link from Monitoring
- **FR:tab.header** (P1): The chat header MUST hold the presence icon with the agent name as its title, such as `FH 1239 agent`, then icon buttons for Open in Claude Desktop, the Chat menu, and Close; every icon of the header MUST have a tooltip and a label, and the header MUST NOT show the presence a second time
  - **FR:tab.header.desktop** (P1): Open in Claude Desktop MUST stay disabled, with a tip that says why, until the host offers it (`REACTOR_DESKTOP_OPEN=1`), because its launch is not proven; a failed open MUST show no error text.
  - **FR:tab.header.menu** (P1): The Chat menu MUST hold Reset chat, which asks to confirm, then clears the history and starts a fresh session; the Tori panel MUST have it, and a PR chat MAY
  - **FR:tab.header.click** (P1): Every control of the header MUST take clicks: the header style MUST mark its buttons and links no-drag so the window drag region never takes them
- **FR:tab.keys** (P1): The message list MUST be one tab stop, so Tab goes from the header to the composer in 3 stops or fewer however many messages exist
  - **FR:tab.keys.feed** (P1): The list MUST be a feed; each message MUST be an article with its position and the count, and focus MUST rove between messages
  - **FR:tab.keys.move** (P1): Up and Down, and J and K, MUST move between messages; Home and End MUST go to the first and the last; Enter and Space MUST expand or collapse the message
  - **FR:tab.keys.enter** (P2): Right Arrow or Enter on a message with controls MUST reach its controls; Esc MUST return to the message, and Esc on the list MUST focus the composer; Cmd or Ctrl with Up in the composer MUST focus the latest message
  - **FR:tab.keys.live** (P2): A new agent message MUST be announced politely, and the focused message MUST show a visible focus style

### FR:composer: Write like Claude Desktop

Project Maintainer needs the composer to work as the Code tab of Claude Desktop does.

- **FR:composer.radius** (P2): The composer MUST use the small radius of the other inputs and buttons
- **FR:composer.model** (P1): The model and the effort MUST be one control with one menu, as in Settings, with models sorted by capability and efforts from low to high; any note on cost MUST be right-aligned subtext
- **FR:composer.slash** (P1): Typing a slash MUST open a list of commands that filters as the owner types and takes the arrows and Enter
  - **FR:composer.slash.list** (P1): The list MUST show each command with a short description, the commands of the chat first and then the commands and skills the agent reports, and MUST filter on the letters after the slash
  - **FR:composer.focus** (P2): A click anywhere in the composer MUST focus the text box, except a click on a button, menu, or other control, which handles itself
  - **FR:composer.draft** (P1): Chat MUST keep the text of each composer by chat id, restore it when the pane closes and opens, the PR changes, or the app restarts, and drop it on send and when its chat is removed.
  - **FR:composer.open** (P2): A chat that opens MUST focus its text box, unless the focus is already in a field
  - **FR:composer.slash.catalyst** (P1): The list MUST put the Catalyst skills the session reports (`catalyst:pr-sweep`, `catalyst:fix`, and the rest) first, above the commands of the chat and every other command, and the session MUST be the source of the list, so a repo with no Catalyst shows none
  - **FR:composer.slash.local** (P1): The chat MUST run `/clear` (a new session, after a confirm), `/model <name>`, `/mode plan|auto`, `/status`, and `/help` itself and say what it did in the thread; an agent chat MUST NOT offer `/clear`, `/model`, or `/mode`, since another session owns them
- **FR:composer.menu.no-plugin** (P2): The plus menu MUST NOT offer plugins
- **FR:composer.box** (P1): The composer MUST be one rounded box that spans the full width of the chat frame; Enter MUST send, Shift+Enter MUST add a line, and an icon-only round Send button MUST stay disabled until there is text
  - **FR:composer.stop** (P1): The round button MUST become Stop while the agent works and the box is empty, and MUST stay Send, which queues the message, when the box has text
  - **FR:composer.strip** (P2): A busy run MUST show a strip on the composer that names the action, and an offline agent MUST show a strip that says the first message starts a session; neither MUST be a banner under the feed
  - **FR:composer.slash.keys** (P2): The arrow keys, Tab, and Enter MUST pick from the list, and Esc MUST close it until the owner types again
- **FR:composer.menu** (P1): A Plus menu at the left MUST offer Add files or photos, Add folder, Slash commands, and Permission mode with Plan; the composer MUST NOT show a separate Attach button or Plan toggle
  - **FR:composer.menu.anchor** (P1): Every menu and popover of the chat MUST open next to its trigger: above it for the composer, below and at the end of it for the header
  - **FR:composer.default** (P2): Host MUST give the model and the effort of the Claude settings of the user as the default values of the view

### FR:read: Read long chats easily

Project Maintainer needs a long chat to stay readable.

- **FR:read.markdown** (P1): Agent messages MUST render headings, lists, tables, and code blocks, and a code block MUST have a Copy button
- **FR:read.collapse** (P1): Only a tool command row and a long message that is history MUST fold, where history is what sits above the view when the feed is pinned to its bottom; anything in that view MUST show in full, a message the owner expanded MUST stay expanded, and an automation prompt MUST fold to 2 lines with Show prompt. Folding MUST NOT shift the scroll position.
- **FR:read.collapse.recent** (P1): A message that just arrived or streams MUST NOT fold.
- **FR:read.pin** (P0): The feed MUST stay at its true bottom whenever its content changes size, MUST stop following on any scroll up by the owner (also a few pixels, and also while a reply streams), and MUST return to the bottom when the owner sends.
- **FR:read.stick** (P0): The feed MUST follow new messages only while the owner is within 48 px of its bottom. A scroll up, an expand or collapse of a row, a text selection, and the focus in a row MUST freeze the follow until the owner scrolls back to the bottom or chooses Jump to latest. While it is frozen, new messages MUST show a chip `{n} new · Jump to latest`. An expand MUST keep the top of its row where it was. The details of a step MUST cap at 320 px with their own scroll, offer Copy, and open output of more than 200 lines in the shared flyout from Show full output. A row the owner opened MUST stay open while the host updates it.
  - **FR:read.empty** (P2): The text of an empty state and the placeholder MUST wrap in balanced lines under a width cap, never leaving one or two words alone on a line
  - **FR:read.perf** (P1): A streamed reply MUST NOT make the chat parse the messages that did not change, and no task of the renderer while a long chat streams MAY take more than 100 ms
  - **FR:read.history** (P1): Opening a chat MUST load the whole transcript of its session and draw the newest rows first, load older pages as the owner scrolls to the top, and end with a `Loaded all history` marker, with tool groups collapsed
  - **FR:tail.all** (P1): The host MUST keep a chat in the background for every PR session it knows and read its transcript again while no view is open, counting only lines written after the chat opened as unread
  - **FR:read.empty.none** (P1): A message with no visible text and no content MUST NOT be drawn at all
  - **FR:read.side** (P1): Every block MUST be pinned to its side: only the owner on the right, every other block (Reactor lines included), the thinking indicator, and the activity rows on the left, with the same max width (72% of the pane, up to 560px) and left-aligned text inside, and a table or code block MUST scroll inside its block
- **FR:read.who** (P1): An agent or automation post MUST show its avatar beside a name and time line that sits above the bubble, never inside it, on the first post of a group; posts of one sender within 5 minutes on one day MUST group, the owner's posts MUST sit at the end with the time above, and a hover MUST show the full time.
- **FR:read.day** (P1): A centered line MUST name the day (`Today`, `Yesterday`, or a weekday with the date) above the first post of each day, before its time.
- **FR:read.new** (P1): When messages arrive while the owner has scrolled up, the feed MUST show a New divider above the first unread message until the feed returns to the bottom.
- **FR:read.look** (P1): Chat MUST give each voice its own lane: the owner as a flat brand-tint bubble at the end; automation as a quiet card with its mark, its name, and its command; the agent as flat text beside a 24px avatar; and Tori with the Reactor logo on a brand gradient
  - **FR:read.look.group** (P2): Chat MUST show the avatar, the name, and the time once for a run of posts by one sender, commands and thinking included, with the same left edge for name, text, and commands; a sender change, a new day, or a gap over 5 minutes MUST start a new run, and a turn of commands only MUST still show the header
  - **FR:read.look.avatar** (P1): Chat MUST draw the mark of every sender (the header icon, the agent of a message, and the card of an automated prompt) with one shared avatar built on the Fluent Avatar, in the same slot: 24px, left of the name, with a presence dot where presence applies; Catalyst MUST show its `{*}` mark and Reactor its logo in that slot
    - **FR:read.look.avatar.circle** (P1): Every avatar MUST be a circle, with a full-contrast mark on a dark gradient for a live agent, dimmed only when offline, and a presence badge on the edge that nothing clips
    - ~~**FR:read.look.avatar.mark**~~: [deprecated: FR:read.look.avatar.mark.size] The mark of Catalyst and of Reactor MUST be 50% of the circle diameter wide and centered, everywhere it sits in a circle
      - **FR:read.look.avatar.mark.size** (P1): The mark of Catalyst, of Reactor, and of Claude MUST be two thirds of the circle diameter wide and centered, everywhere it sits in a circle
  - **FR:read.look.align** (P2): Chat MUST align the agent and automated blocks to the start and the owner's blocks to the end, each as wide as its content up to 90% of the pane, and MUST use the whole pane width with no centered column
  - **FR:read.look.gutter** (P2): Chat MUST put the avatar of a sender other than the owner in a left gutter, level with the first line of the message, with the name and the time above the block and outside it; the time of an owner message sits above the bubble, at the end
  - **FR:read.dateline** (P2): Chat MUST show a day as a full-width rule with the label centered on it, and the label MUST have the pane background so the rule does not pass through the text
  - **FR:read.look.theme** (P2): Chat MUST read in light, dark, and forced colors, and MUST NOT use color as the only signal
- **FR:read.delivery** (P1): Chat MUST show a message to the agent (a PR note) as an owner message, also with no live session, with a muted line under it that reads `Saved, sends with the next run`, `Delivered`, or `Seen by the agent` from its `delivery` field.
- **FR:read.activity** (P1): The chat of a PR MUST show the activity feed of the host (`view.activity`) as compact Reactor and Tori rows by time, with no live session too, under one sender header for consecutive rows of one sender, each with an icon and a state chip that a row with the same id updates in place; a failed or cancelled row MUST offer Details with the states the host recorded and their times, the reason (`No reason given. Try again.` when it has none), Try again, and Open log, a held row MUST show its reason and Start anyway, and pin and refresh MUST NOT show.
  - **FR:read.activity.fix** (P1): The newest note that an agent or one host step can fix MUST carry one button that sends the fix as a prompt or runs the step; a note that waits on a person or on time MUST carry none
- **FR:read.activity.live** (P1): While the chat of a PR is open, the page MUST read its activity feed again every second and at once after an action of the owner, show a Requested row at once for that action until the host row of the same action replaces it in place, and show only the rows of that PR, whether the action came from the board row, the PR menu, or the top bar.
- **FR:read.activity.detail** (P1): Each activity row MUST show the one-line summary of the host (never the alias of the PR of the chat, with the cause of a cancel or failure inline) and open a detail of only the fields the host recorded (trigger, what was asked, who and why, queued, started and ended times, duration, result, run id), and MUST say `No reason given. Try again.` only when the host flags that it recorded none.
- **FR:read.command** (P1): Each place that shows the command of a run (the activity detail of a chat, the run flyout, and its copied details) MUST label it `Command` and use one component: a summary (program, model, effort, tools allowed, blocked), sections that open for Instructions, Allowed, Blocked, and Other flags with one rule or flag per line, and Copy of the whole command with each argument quoted when the host has the arguments
- **FR:read.report** (P2): Chat MUST fold the Decisions, Open threads, and Suggested tasks sections of an agent report (a heading and a list, never the first paragraph) into one line such as `Decisions (3) · Open threads (2) · Suggested tasks (4)` that opens in place.
- **FR:read.steps** (P1): A tool step MUST be one row with an icon for its kind, a verb, and its target; three or more steps in a row MUST fold into one row that names the count
- **FR:read.code** (P2): A code block MUST show its language and a Copy button that says Copied for a moment, and MUST fold a block of more than 20 lines to 12 with Show all
- **FR:think** (P1): While the agent works, Chat MUST show in the agent lane a label that names the step with a moving highlight, then a caret after the streamed text, with no dots
  - **FR:think.mark** (P2): The label MUST line up with the text of the steps above it, with an atom whose electrons orbit left of that column
  - **FR:think.still** (P1): Under reduced motion, the atom and the label MUST be still and the caret MUST be solid
  - **FR:think.status** (P2): Chat MUST announce once that the agent is thinking, and the finished message, in one polite status region outside the feed; the feed MUST NOT be a live region
- **FR:read.layout** (P2): Messages MUST use compact spacing and a width cap; the list MUST keep the bottom in view while new text arrives, and MUST show Jump to latest when the owner scrolled up
  - **FR:read.jump** (P1): One shared Jump to latest control MUST serve every chat: it MUST show only when the feed is scrolled more than a short way from its bottom, MUST never show at the bottom, MUST be solid, and MUST sit at the end of the line; a message of the owner MUST always land at the bottom

- **FR:read.space** (P1): Messages MUST have a paragraph gap of about 0.75em, a line height of 1.58, and list spacing that reads easily
- **FR:read.tables** (P1): A table MUST keep its headers on one line, sit in its own horizontal scroll area with a label that a key can focus when it is wider than the message, have cell padding, subtle row dividers, a header weight and background, and right-aligned numbers
  - **FR:read.tables.fold** (P1): Folding a message MUST NOT cut a table, a list, or a code block in half
- **FR:read.noise** (P2): The feed MUST NOT show the note Claude Code writes when a step is interrupted
- **FR:read.steps.fold** (P1): Tool steps MUST be collapsed by default into one row such as `Ran 3 commands`, even for one step, and expand to show them
  - **FR:read.steps.group** (P1): Consecutive tool calls between two messages MUST form one group, whatever the tools, collapsed by default as one muted line of counts by kind in plain words such as `Ran 2 commands, messaged agent 3 times` with a chevron and no command text; it MUST expand to a bordered card with one row for each call that opens to the `$ command` and its output; while the group runs it MUST show one `Running command…` or `Running n commands…` line with a spinner (`Running…` when a tool is not a command), open to the same rows, and MUST NOT show a tool name of null or the text of a command outside the opened rows
- **FR:who.merge** (P2): Claude and Catalyst MUST be one sender named Catalyst, shown with a Catalyst mark of an asterisk in braces, as Reactor is shown with an atom in braces

### FR:who: Name who wrote each message

Project Maintainer needs to tell what they typed from what automation sent.

- **FR:who.owner** (P1): Chat MUST name You only for a message the owner typed
- **FR:who.automation** (P1): Chat MUST name Reactor or Catalyst, with its icon, for a prompt that Reactor or Catalyst sent, found from the message origin, its command and skill markers, or its run kind; a slash command that Reactor sent MUST be one Reactor message block on the left, with the Reactor icon and name above and the command in the block, such as `/catalyst:pr-sweep 57`, with its arguments (the repo alias and number when a PR chat has none), and the skill prompt it expanded to MUST fold under that line rather than show as a message; a command the owner typed in Claude Desktop is the owner's
  - **FR:who.automation.source** (P1): A line that no person typed MUST NOT show as a person: a task that Reactor wrote shows as Reactor, a helper report shows as one closed step, and a system line of the agent tool does not show
- **FR:who.command** (P1): The line of a Catalyst action that Reactor ran MUST show the exact command, such as `/catalyst:pr-sweep 2508 autonomous`, with the full name and the PR number, and never the alias of the repo
- **FR:who.agents** (P2): Chat MUST name the AI that wrote a prompt, with its icon, for Claude, Gemini, Copilot, and Codex, and a generic robot icon for any other agent

### FR:tori: Talk to Tori, the agent of Reactor

Project Maintainer needs one agent that knows Reactor and every PR, apart from the agent of each PR.

- **FR:tori.agent** (P1): Reactor MUST name its manager agent Tori, and the label of the entry MUST say Chat; Tori MUST know Reactor, its state, and all PRs, and MUST NOT be the agent of one PR
- **FR:tori.panel** (P1): Chat with Tori MUST open in a panel of its own with no PR and Chat split and no PR pane, and MUST be reachable from the left nav, Settings, Monitoring, and the top bar when the left nav is hidden
~~**FR:tori.about**~~: [deprecated: FR:tori.panel] The PR chat offered Ask Tori about this chat.
- **FR:tori.icon** (P1): Tori's button MUST draw the Reactor mark in one color at 20px with the contrast of the nav icons, tooltip Chat; the colored avatar MUST stay inside the chat.
- **FR:tori.toggle** (P1): The Chat button MUST toggle Tori with aria-pressed, and Esc MUST close her.
- **FR:tori.dock** (P2): Tori MUST open as an overlay above the page, Settings, and Monitoring and under the nav fly-outs; a Dock switch in her header MUST put her beside the list, and the choice MUST persist for the owner, undocked by default.
- **FR:tori.setting** (P1): Settings MUST show the switch Let Tori fix problems, off by default, with the line `Uses AI. At most N checks per hour.` that status carries as `copy`; it saves through `POST /api/tori/fix`.
  - **FR:tori.setting.place** (P2): Settings MUST show the switch in the Sweep card below the Auto-sweep group, in the row style of the other switches, with the cost line under it
  - **FR:tori.setting.nest** (P2): Let Tori fix problems MUST be a child row of the Auto-sweep row of Settings, in the row style of the other sub-rows, with its cost line in an info balloon on the label
  - **FR:tori.dismiss** (P2): A floating Tori panel MUST close on a press outside it, except on its own toggle or on a menu, popover, or dialog opened from inside it; a docked panel stays open
- **FR:tori.offer** (P1): While status carries `offer`, her chat MUST show it once with Turn on and Not now; Turn on MUST answer `on`, and Not now MUST answer `not-now` and not show again.
- **FR:tori.activity** (P1): Her chat MUST show her PR activity only as one collapsed row, `Tori checked N PRs, fixed M`, that opens to one line for each PR and action, with the same action on the same PR merged into one line with a count, and each line opens to why, the evidence, and the result.; the group and its lines MUST use the same collapsed tool row as the tool steps of any chat, opening in flow
- **FR:tori.autosweep** (P1): When status lists `start-auto`, her chat MUST show its text with one Start Auto-sweep button that calls `POST /api/tori/start-auto`.
- **FR:tori.cap** (P1): When status carries `capped`, her chat MUST say once in one plain sentence that she paused for the hour or the day.
- **FR:tori.context** (P1): When the chat of Tori opens while a PR is open in the pane or the chat of a PR agent is active, it MUST show above the prompts a context line that does not look like a prompt: a PR state icon, the muted label `Context`, `{alias} {n}`, and a small remove button, with no border and no fill; hover and keyboard focus MUST show a small card with the PR title and state. The host MUST attach a read-only summary of the tail of that agent chat
  - **FR:tori.context.summary** (P1): Host MUST build the summary from the last 20 messages of the transcript as text, never the raw file, cut at a size cap, with the PR and the agent session id
  - **FR:tori.context.remove** (P1): The remove button MUST detach the context at once, and Tori MUST NOT read the agent chat after it
  - **FR:tori.context.prompts** (P1): With the context showing, the chat MUST offer the prompts of the first state that matches, and MUST show none with no PR attached; one click MUST send the prompt, and no prompt names the PR. A decision waits: `What is the decision?` and `What do you recommend?`. A run is in progress: `What has it found so far?` (review), `What is it changing?` (update or sweep), or `Which round is it on?` (PR loop), and `Is it on track?`. Failed checks or a conflict: `Why is CI failing?` or `What conflicts?`, and `Fix it`. Only CI runs: `What is CI checking?` and `Is it on track?`. Stuck (parked, held, stalled, or a failed last run): `Why is this stuck?` and `Fix it`. A review is asked of the owner: `What should I look at first?` and `What are the risks?`. It waits on others: `Who is it waiting on?`. Else: `What's next for this?` and `Summarize this`. Only when a run ended in the last hour, it MUST add `What did the agent just do?`
  - **FR:tori.context.slash** (P1): A PR agent chat MUST list `/tori` first among the commands of Reactor, and it MUST open the chat of Tori with that PR as the context, and the agent session MUST get no message
  - **FR:tori.context.nav** (P1): When the owner opens Tori from the rail with a PR open in the pane, the chat MUST open with that PR attached
  - **FR:tori.context.readonly** (P1): Tori MUST NOT send a message into the session of a PR agent from this path; she answers the owner, and hands a change to the PR agent with `message_agent`, which she MUST be able to load and MUST use at once when the owner asks for the change
- **FR:tori.look** (P2): Tori MUST show the Reactor logo as its avatar
- **FR:tori.intro** (P1): A fresh Tori chat MUST show her greeting as centered placeholder content, not as a message: her icon, the heading `Hi, I'm Tori 👋`, one muted line that she helps the owner be more productive with Catalyst and Reactor, and the suggestion chips, with no bubble and no name or time line; the greeting MUST go when the first message exists; Tori alone MAY use an emoji
- **FR:tori.persona** (P1): Tori MUST follow a versioned persona file: concise, fun, and professional; straight to the point; one sentence when one is enough; a little fun now and then, never in every message; no guessing; never an answer from cached or stale state without saying so; managing the agent sessions is her primary job
- **FR:tori.persona.model** (P1): Tori MUST NOT state a model name or version as a fact about herself; the model shows only in the model menu.
- **FR:tori.persona.sessions** (P1): Tori MUST be able to list and message other sessions, start sessions in other repos, and hand work off, with no approval prompt, and MUST say in one sentence what she did and link the session; the chat MUST record the ids that its start_session calls return, from their results in the transcript so the list survives a restart, MUST allow stop_session only for those, and the guard MUST deny stop, archive, and delete of any other session, and every hard rule on outward writes stays.
- **FR:tori.issue** (P1): Tori MUST have a tool that files an issue in `Xerilium/catalyst` for something she lacks, saying what is needed and why, fully anonymous: no PR, repo, file, person, or content from the repos of the owner
  - **FR:tori.issue.confirm** (P1): While the confirm flag is on, which is the default, the tool MUST file only after the owner clicks on a card that shows the exact title and body (`FR:tori.consent`)
- **FR:tori.web** (P1): Tori and the chats MUST have a read-only tool that opens one page and returns its text, only when the owner turned on Let agents read sites (setting `queue.agent.web`, default off) and only for a host in Sites agents may read (setting `queue.agent.webSites`, default empty). The tool MUST NOT click, type, fill a form, download, or run script of an agent.
  - **FR:tori.web.allow** (P1): The tool MUST refuse a page whose host is not in the list, and a page that redirects to a host that is not in the list, each with a plain reason that names the host. It MUST accept only `https` addresses with no user name or port.
  - **FR:tori.web.view** (P1): The page MUST load in a hidden view in the signed-in partition of the PR pane, and the view MUST NOT take the visible tab. The request filter MUST be for each web contents: the hidden view MAY load hosts of the list, and the PR pane MUST keep its GitHub-only lock, so it refuses a listed host that is not GitHub. The tool MUST return only text, never a cookie, storage, or token, and MUST NOT sign in or handle a password.
  - **FR:tori.web.limit** (P1): The tool MUST cut the text at 20 000 characters and allow at most 12 reads in a minute, and MUST say so in its answer.
  - **FR:tori.web.history** (P1): Each read, allowed or refused, MUST write one History entry with the address, the agent, and the PR.
- **FR:tori.name** (P2): The sessions of Tori MUST carry the title `Catalyst-Reactor-Tori`.
- **FR:tori.context.api** (P1): The owner MUST be able to attach a PR to the chat of Tori with `POST /api/chat` `{reactor:true, context:{repo, number, chatId?}}` or `POST /api/chat/:id/context` `{context}`, and detach it with `{context:null}`. The view of Tori MUST carry `context:{repo, number, sessionId?}` while it is attached, and a new attach MUST replace the earlier one.
  - **FR:tori.context.block** (P1): While a PR is attached, each turn of Tori MUST get a read-only block with the PR key, the id of the agent session, and the summary of `FR:tori.context.summary`: each tool step reduced to one line with the count, secrets removed, at most 6000 characters. In a turn with a PR attached only the read tools and the page and issue tools of Tori MUST run, and any other tool MUST be refused.
- **FR:tori.kb** (P3): Tori SHOULD later use a knowledge base of Catalyst and Reactor issues, to answer from known issues and to avoid a duplicate

### FR:presence: Show whether the agent is there

Project Maintainer needs to see, as in Slack or Teams, whether an agent is working, available, or offline.

- **FR:presence.states** (P1): Host MUST give a PR agent one of three states: working while a run or a turn goes, available whenever the chat can start or resume a session, which includes a PR or Tori with no session yet, and offline only when the agent cannot run, such as a run in the cloud or a failed sign-in
  - **FR:presence.states.http** (P2): Host MUST answer the state of a PR agent without opening the chat
- **FR:presence.show** (P1): Page MUST show the state as a dot and a label in the chat header, and MUST offer the same dot and label with a Talk to the agent button for a card
  - **FR:presence.show.offline** (P2): The first message to an offline agent MUST start a session from the PR context through the Catalyst startup actions

### FR:states: Say what state the chat is in

Project Maintainer needs every state of the chat to look finished.

- **FR:states.loading** (P1): Chat MUST show a skeleton with the geometry of the feed while it opens, and no spinner
- **FR:states.empty** (P1): Chat MUST show a centered empty state with the avatar, a title, and up to three suggestions that fill the box and do not send; an offline agent MUST say that no session exists yet
- **FR:states.signedout** (P2): Chat MUST replace the feed with a Sign in action when Claude Code is signed out, and MUST disable the composer
- **FR:states.blocked** (P1): Chat MUST show a blocked tool call as a message from Reactor, with the Reactor avatar and a warn look, that reads `Blocked: {reason}. {what to do instead}` (never `Refused`, never a red alert), at most once for the same text in a turn.
- **FR:states.errors** (P1): Chat MUST show an error as a row in the feed where it happened, with one action, and MUST keep the text that failed to send
- **FR:head.presence** (P1): The header MUST show the agent icon, a clean one-color mark on a solid brand tile, with a presence badge on it, left of the agent name with the PR number, and no separate presence circle; a tip and a label MUST name the state and the step while the agent works
  - **FR:head.name** (P1): The header of a PR chat MUST name its agent `{repo} {number} agent`, as the chip of the toolbar does, and MUST NOT offer the sessions switcher, which only the global Chat panel has
  - **FR:head.alias** (P1): Chat MUST show a repo by its alias in Reactor, the same short name as the PR list and the agent chip, in the header, the switcher, the started-session rows, and the activity rows
  - **FR:presence.toggle** (P1): The presence of the agent of a PR MUST show as a dot on the left of the Chat tab label, 6px from it, in the shared presence colors (working is the brand color, never red), with the shared presence colors and states (Available, Working, Waiting for you, Offline), and its tooltip MUST name the agent and the state as `{alias} {n} agent · Available`; the top bar of the pane MUST NOT show a presence chip
  - **FR:notify.reply** (P1): While the owner is not on the Chat tab of a PR, a reply of its agent MUST show a note anchored to the Chat tab, `{alias} {n} agent replied` with a one-line preview, that opens the chat on click, closes after 8 seconds or on Esc, and queues at most one for each agent
  - **FR:head.icon** (P1): The header MUST show the shared agent glyph with a clearly visible presence badge at its bottom-right corner, ringed in the header color so it never clips, with a tooltip naming the status; a working agent MAY pulse the badge only
  - **FR:a11y.switch** (P2): The session switcher MUST be a labelled menu, and each agent entry MUST name its presence in words, not only in its dot
  - **FR:a11y.focus** (P2): When Esc closes the chat panel from inside it, focus MUST return to the Chat toggle
  - **FR:read.history.anchor** (P2): When an older page loads above the viewport, the message the owner reads MUST stay where it is
  - **FR:read.retry** (P2): When a chat fails to open and names no next action, the chat MUST offer Try again
    - **FR:read.retry.once** (P2): A chat error with a Try again action MUST NOT also say to try again in its text
  - **FR:read.history.step** (P2): An older page MUST hold fewer rows than the first page, so the frame that draws it stays short
  - **FR:a11y.ask** (P2): An open ask MUST be announced once in the polite status region, and each free-text box of the card MUST name its question
  - **FR:read.markdown.edges** (P2): A message MUST render a blockquote, a rule, strikethrough, task items as read-only checkboxes, nested and loose lists, and long links and code inside its block; an image MUST show as a link and never load
  - **FR:read.copy** (P2): A finished agent message MUST have a Copy message button that copies its text and shows Copied for a moment; a streaming message MUST have none
  - **FR:presence.map** (P1): One presence map MUST colour every surface that shows an agent (the chip, the Chat tab dot, the header badge, the switcher, and the reply note): Working is the brand color, Waiting for you is the attention color, Available is green, Offline is a grey ring, and never red; an open ask MUST show Waiting for you in the header
  - **FR:tab.web** (P3): A web shell has no pane, so the address `?chat=owner/repo#n` MUST open the chat of that PR in the panel of Tori
  - **FR:composer.ring** (P2): The composer MUST show one focus ring, on its frame, and none on the box inside it
  - **FR:tail.robust** (P1): The reader of a session transcript MUST never throw and never hold the loop: a file over 4 MB reads only its end in async slices, a corrupt or half-written line is skipped, and a missing file, a folder, or binary bytes read as no messages
  - **FR:tail.session** (P1): The host MUST read the transcript of every idle open session again at a short interval, whether or not a view is open, so a line written from Claude Desktop, a terminal, or another agent shows in the next view and in the reply note without a refresh
    - **FR:tail.session.cheap** (P2): The host MUST NOT read an unchanged transcript again, or start a read while the last one runs
  - **FR:head.tile** (P1): The agent icon MUST be a white mark on a dark gradient tile that keeps its contrast in the light and the dark theme, at the header and post sizes: Reactor deep indigo to teal, Catalyst teal to indigo
- **FR:kinds.agent** (P1): The chat MUST open with any agent of the owner as its own kind, an agent chat: Page MUST send each message to the agent itself and never through Tori; MUST show the role, the presence, the permission mode (read only), and the latest report; MUST queue a message while the agent works; MUST show a message the agent holds for approval as a notice in the thread; MUST NOT offer a way to change the model, the mode, or the session of the agent; and MUST offer Open in Claude Desktop only when the host can open it
- **FR:kinds.agent.picker** (P1): A shared Chat with agent control MUST open the chat of the one agent in scope, or ask which one when several are, from the release view, the sessions switcher, and the Agents list
- **FR:attention.unread** (P1): The Chat icon MUST show one badge with the unread agent messages and the unread messages of Tori; the badge MUST use the accent when any needs the owner, else a muted color; opening a chat MUST clear its unread messages
- **FR:switch.list** (P2): The chat header, and the Tori panel, MUST offer a Switch session popover that lists the active and recent PR agent sessions, from the sessions that Monitoring lists, with working first, each with its presence badge, repo and PR number, and a one-line status; the popover MUST work by keyboard and MUST show no button when no session has a PR
  - **FR:switch.open** (P2): A pick MUST open that PR on its Chat tab, because this entry asks for the chat; the PR of the open chat MUST show as disabled

### FR:work: Count chat work like other AI work

Project Maintainer needs chat work to show in Monitoring and History so that nothing hides.

- **FR:work.count** (P1): Host MUST show a chat as an AI session in Monitoring and in the capacity ring, as `Chat`, and MUST count it toward the cap of Reactor on parallel AI runs
  > - @req FR:reactor/sweep-driver/governor.sessions
  - **FR:work.count.over** (P1): Host MUST start a chat at once even when the cap is full, MUST start no automated run while the count is at or over the cap, and MUST keep the slot of the chat so the count settles back to the cap as automated runs end
- **FR:work.wip** (P1): Host MUST own the WIP label while a chat turn changes the PR, and MUST remove it when the turn ends only if Reactor added it
  > - @req FR:reactor/sweep-driver/wip
  - **FR:work.wip.read** (P2): Host MUST NOT add the label for a turn that only reads, comments, or reviews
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
- **NFR:no-prompt** (P0): The chat MUST NOT show a permission prompt or wait on the owner for an allowed tool call; the host MUST decide each call at once: it MUST split a compound command into its subcommands, allow it when no subcommand hits a deny rule, and refuse it with a plain reason and what to try when one does; an unknown command MUST run unless it holds a denied token. The deny rules are the owner hard rules (merge, ready, protected labels, push to the default branch, force push), a delete or a write outside the working folder, sudo, a script piped from the web, and a read of a credential. Every command of Catalyst MUST run. Plan mode MAY refuse a change but MUST NOT ask. The same step refused twice in a turn MUST end the turn with one plain sentence. Sweep runs MUST use the same deny rules
- **NFR:copy.colon** (P2): Every sentence that Reactor shows or sends MUST capitalize the first word after a colon, and no sentence MAY carry an action id or the words `Working on it`
- **NFR:local** (P1): Host MUST serve the chat on the loopback address only

## Data Model

- **FR:$chat-view** (P2): **Chat View** — What the page shows for one chat.
  - `chatId` (string)
  - `kind` (string) — `pr`, `reactor`, or `repo`
  - `prNumber` (number?)
  - `state` (string) — `idle`, `busy`, `turn`, or `error`
  - `busyBy` (object?) — the run and its action while `state` is `busy`
  - `messages` (object[]) — the history, oldest first
  - `queued` (string[]) — messages that wait for the next tool round or the end of the turn
  - `model`, `effort`, `plan` — the settings of the chat
  - `commands` (string[]) — slash commands and skills
  - `spawned` (object[]) — the sessions this chat started, each with its chat id and repo
  - `canDesktop` (boolean) — whether the session can open in Claude Desktop
  - `error` (object?) — the plain sentence and the next action

## Later (not built)

These requirements have no code yet, or no proof. Priorities stay as written. This list records state and decides nothing.

- `FR:composer.menu`: the `Add folder` item
- Not proven: `FR:tab.toggle`, `FR:head.tile`, `FR:read.tables.fold`, `FR:work.count.over`, `NFR:first-token`
- `FR:tori.kb`

## Architecture Constraints

- Host MUST build the chat on the Claude Agent SDK and resume the saved session by id; it MUST NOT use another protocol
- Host MUST answer each permission request of the SDK from the rules at once, and MUST NOT send one to the page
- Host MUST keep chat code behind injected edges, so no test starts a real agent

## External Dependencies

- `@anthropic-ai/claude-agent-sdk` — runs and resumes the agent session
