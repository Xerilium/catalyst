---
id: reactor/focus
title: Reactor Focus
description: Walks the owner through the PRs that wait on them one at a time, in an explained order, with one action per card.
dependencies:
  - reactor/actions
  - reactor/board-page
  - reactor/decisions
  - reactor/followups
  - reactor/queue
  - reactor/sweep-driver
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor Focus

## Purpose

Let the owner clear the PRs that wait on them one at a time, most valuable and cheapest first, across every repo and group, with the PR in view and one clear next action on each card. Focus uses only the owner actions the board already has. Autopilot stays the only way a PR merges.

## Scenarios

### FR:enter: Start, leave, and resume a walkthrough

Project Maintainer needs to start a walkthrough in one step from anywhere on the board, and leave and return without losing their place, so that triage runs as one session.

- **FR:enter.@page** (P1): Interface: `<FocusView host={host} />`, shown by Page in place of the list area while Focus is on
  - **FR:enter.@page.pane** (P1): Page MUST keep the browser pane beside Focus
  - **FR:enter.@page.open** (P1): Page MUST open the pane when Focus starts
  - **FR:enter.@page.hide** (P1): Page MUST NOT reopen the pane after the owner hides it during Focus
  - **FR:enter.@page.load** (P1): Page MUST load the PR of the current card in the pane
    > - @req FR:reactor/board-page/keys.open
- **FR:enter.button** (P1): Page MUST show a `Focus` split button with the card count of the current filter in the command bar
  > - @req FR:reactor/board-page/filter.counts.same
  - **FR:enter.button.scope** (P1): The primary part MUST start a walkthrough of the current filter
  - **FR:enter.button.place** (P1): The button MUST sit next to `Refresh list`
  - **FR:enter.button.menu** (P1): The menu MUST offer `Focus this view` and `Focus all repos`, each with its card count
  - **FR:enter.button.line** (P1): Each menu item MUST say in one short line what it covers
  - **FR:enter.button.one** (P2): The menu MUST show one item when the view already covers every repo
  - **FR:enter.button.hidden** (P2): Page MUST disable the button and say `Nothing waits on you` in its tooltip while the queue is empty
- **FR:enter.nav** (P1): Page MUST show a `Focus` item in the navigation
  - **FR:enter.nav.on** (P1): The item MUST select while Focus is on
- **FR:enter.key** (P1): `f` on the board, with no text field focused, MUST start Focus
  - **FR:enter.key.help** (P1): The cheat sheet MUST list `f`
    > - @req FR:reactor/board-page/keys.help
- **FR:enter.group** (P1): Page MUST show a play icon in the header of the group Needs decision
  - **FR:enter.group.click** (P1): A click on the icon MUST start Focus with only the cards of that group
  - **FR:enter.group.other** (P2): Page MUST show the icon in the header of each group, parent or leaf, whose rows wait on the owner
  - **FR:enter.group.tip** (P1): The icon MUST carry the tooltip `Focus these (n)` with the count of its cards
  - **FR:enter.group.text** (P1): Page MUST NOT show a text button for Focus in a group header
  - **FR:enter.group.hover** (P1): The icon MUST show on hover and keyboard focus only, as the Choose repos chevron does
  - **FR:enter.group.count** (P1): The group count MUST stay visible while the icon shows
- **FR:enter.tile** (P1): Page MUST show a play icon on the Needs me tile that starts Focus on all cards for the owner
  - **FR:enter.tile.hover** (P1): The icon MUST show on hover and keyboard focus only, as the Choose repos chevron does
  - **FR:enter.tile.count** (P1): The tile count MUST stay visible and shift left while the icon shows
- **FR:enter.exit** (P1): `Esc` with no text field or menu open MUST leave Focus and show the list
  - **FR:enter.exit.row** (P1): The list MUST put the keyboard focus on the row of the last card
  - **FR:enter.exit.keep** (P1): Leaving MUST keep the position, the skips, the snoozes, and the pins
- **FR:enter.resume** (P1): Page MUST save the Focus state (`FR:$focus-state`) with the page state
  > - @req FR:reactor/board-page/keep.save
  - **FR:enter.resume.card** (P1): Page MUST continue at the saved card after a restart or a return while its PR waits on the owner
  - **FR:enter.resume.open** (P1): Page MUST reopen Focus after a restart when the owner had not left it
  - **FR:enter.resume.stale** (P2): Page MUST continue at the next card when the saved card no longer waits on the owner
  - **FR:enter.resume.scope** (P2): Page MUST resume only a walkthrough of the same scope
  - **FR:enter.resume.expire** (P2): Page MUST drop a saved walkthrough after 12 hours with no activity
  - **FR:enter.resume.reset** (P2): Page MUST offer `Start over` in the header of Focus
  - **FR:enter.resume.clear** (P2): `Start over` MUST clear the skips, the snoozes, the pins, and the counts of the walkthrough

### FR:queue: Show only what waits on me

Project Maintainer needs the queue to hold the PRs whose next move is theirs, in the scope they picked, so that they never see work that Reactor does.

- **FR:queue.set** (P0): Page MUST queue a PR only while its group is a leaf that waits on the owner
  > - @req FR:reactor/queue/groups.tree.needs
  >
  > The leaves are Draft review, Publish draft review, Recommend: Approve, Recommend: Request changes, Needs decision with its suggested tasks, Needs live test, and the four Needs Autopilot leaves.
  - **FR:queue.set.never** (P0): Page MUST NOT queue a PR from Queued for AI, Paused, Snoozed, My WIP, or Waiting on others
  - **FR:queue.set.group** (P1): Page MUST read the group of a pinned PR from `detail.pinnedFrom`
- **FR:queue.scope** (P1): Page MUST apply the collection, repo, milestone, and search selection of the board to the queue
  > - @req FR:reactor/board-page/filter.combine
  - **FR:queue.scope.lens** (P1): Page MUST ignore the Needs me lens
  - **FR:queue.scope.change** (P1): Page MUST rebuild the queue when the selection changes, and keep the current card when it still fits
  - **FR:queue.scope.label** (P1): Page MUST name the selection in force in the header of Focus
  - **FR:queue.scope.clear** (P1): Page MUST show a clear button beside the name of the selection
- **FR:queue.cross** (P1): Page MUST draw the queue from every repo and group in the selection, with no repo or group walked alone
- **FR:queue.live** (P1): Page MUST add a PR to the queue when it starts to wait on the owner
  - **FR:queue.live.drop** (P1): Page MUST remove a PR from the queue when it stops waiting on the owner
  - **FR:queue.live.chip** (P1): Page MUST show added PRs as a `+n new` chip in the header
  - **FR:queue.live.fold** (P1): A click on the chip MUST fold the added PRs into the queue at their scored place
  - **FR:queue.live.calm** (P0): Page MUST NOT change the card, its draft, its answer, or its action while the owner works
  - **FR:queue.live.gone** (P1): Page MUST mark a shown card `This PR changed` when its PR stops waiting on the owner
  - **FR:queue.live.keep** (P1): Page MUST keep a changed card until the owner moves on
- **FR:queue.notify** (P1): Page MUST hold the notices that name a PR in the queue while a card is open
  - **FR:queue.notify.after** (P1): Page MUST show the held notices in the tray after the walkthrough
    > - @req FR:reactor/board-page/notify

### FR:order: Do the right thing next

Project Maintainer needs the order to move work forward in every repo, not only the nearest or the easiest, so that they can read why a card is next.

- **FR:order.score** (P0): Page MUST order the queue by tier, then by unblock value, then by effort
  - **FR:order.score.values** (P0): Page MUST give every card the three values
  - **FR:order.score.tier** (P0): Tier MUST be the lowest number that applies, from `0` to `3`
    > - @req FR:reactor/queue/rows.fields.importance
    > - @req FR:reactor/queue/rows.milestone
    - **FR:order.score.tier.0** (P0): Tier MUST be `0` for Release: Blocker, a milestone due within 3 days or past due
    - **FR:order.score.tier.1** (P0): Tier MUST be `1` for Release: Priority or a milestone due within 14 days
    - **FR:order.score.tier.2** (P0): Tier MUST be `2` for Release: Stretch or a later milestone
    - **FR:order.score.tier.3** (P0): Tier MUST be `3` for a PR with none of these
  - **FR:order.score.unblock** (P1): Unblock value MUST be `2` when the action lets an Autopilot PR merge
    - **FR:order.score.unblock.stack** (P1): Unblock value MUST be `1` when an open PR stacks on this PR or names it as blocker
    - **FR:order.score.unblock.none** (P1): Unblock value MUST be `0` otherwise
  - **FR:order.score.effort** (P1): Effort MUST be the owner minutes of the PR
    > - @req FR:reactor/queue/policy.minutes
    - **FR:order.score.effort.decision** (P1): Effort of a decision MUST be its count of questions, and `1` when every question has a recommended option
  - **FR:order.score.age** (P1): Page MUST lower the tier of a card by one for each 3 days it waits on the owner
    - **FR:order.score.age.floor** (P1): The tier MUST NOT fall below `0`
- **FR:order.mix** (P1): Page MUST NOT run 3 cards of one repo in a row while another repo waits at that tier
- **FR:order.quick** (P1): Page MUST place cards that need one click before other cards of the same tier and unblock value
  > One click means an approve with a clear verdict, or a decision with a recommended default.
- **FR:order.stable** (P1): Page MUST score the queue when it builds and when the owner moves to the next card
  - **FR:order.stable.calm** (P1): Page MUST NOT reorder cards behind the owner at any other time
- **FR:order.why** (P0): Card MUST show one line of at most 8 words that says why it is next
  - **FR:order.why.parts** (P1): The line MUST name the Release label or the milestone for tiers 0 to 2
  - **FR:order.why.unblock** (P1): The line MUST name `unblocks Autopilot` or `unblocks #n` for an unblock value
  - **FR:order.why.minutes** (P1): The line MUST end with the minutes
  - **FR:order.why.detail** (P2): Card MUST show the three values and the age in a popover on the line
- **FR:order.steer** (P1): Page MUST let the owner steer the order with the controls below, each also by key (`FR:keys`)
  - **FR:order.steer.skip** (P1): `Skip` MUST move the card to the end of the walkthrough and count it as skipped
  - **FR:order.steer.later** (P1): `Later` MUST snooze the PR with the board snooze, open the picker of times, and count it as snoozed
    > - @req FR:reactor/actions/set.kinds
  - **FR:order.steer.next** (P1): `Do this next` on a card of the queue MUST move it to the place after the current card
  - **FR:order.steer.pin** (P2): `Pin first` MUST keep a card first in the queue until the owner finishes or releases it
    - **FR:order.steer.pin.max** (P2): The queue MUST list at most 3 pinned cards
  - **FR:order.steer.drag** (P3): The queue strip MUST let the owner reorder the next 5 cards by drag and by keyboard

### FR:view: Read one calm card

Project Maintainer needs a quiet card with one clear action, so that Focus never feels noisy.

- **FR:view.header** (P1): Header MUST show `Focus` and `n of N · ~m min left`
- **FR:view.exit** (P0): Header MUST show a clear `Exit Focus` button at its top right
- **FR:view.scope** (P1): Header MUST show the scope and the mode as one compact control, such as `All · 12`
- **FR:view.card** (P1): Card MUST show the title and the repo and PR reference
- **FR:view.why** (P1): Card MUST show one line that says why it is next
- **FR:view.rec** (P1): Card MUST show the AI recommendation as one line
- **FR:view.alt** (P1): Card MUST show the alternative actions in a quiet secondary row
- **FR:view.skip** (P1): Card MUST show `Skip` and `Later` as quiet text buttons
- **FR:view.keys** (P1): Page MUST show the shortcuts in a `?` popover, and as subtle key hints on hover only
- **FR:view.text** (P0): Page MUST derive each line of the card from structured fields, never from joined labels

### FR:card: Decide each PR on one card

Project Maintainer needs the card to say what the PR is, why it is theirs, and what to do, so that most cards take one action.

- **FR:card.content** (P0): Card MUST show the PR title, repo, and number, and why the PR is the owner's
  > - @req FR:reactor/queue/list.reason
  - **FR:card.content.why** (P0): Card MUST show the line of `FR:order.why` and a one-line AI recommendation
  - **FR:card.content.nolines** (P1): Card MUST show `No recommendation yet` and keep the recommended action to `Review` when no recommendation exists
- **FR:card.primary** (P0): Card MUST show the recommended action as one large primary button with its key
  > - @req FR:reactor/queue/list.action.set
  - **FR:card.primary.one** (P0): Card MUST show no other primary button
  - **FR:card.primary.map** (P1): The recommended action MUST follow the action of the row, as the table of the data model maps
  - **FR:card.primary.confirm** (P1): A card MUST NOT ask for a confirm dialog
    > - @req FR:reactor/board-page/act.now.approve
- **FR:card.alternatives** (P1): Card MUST show 1 to 3 alternative actions as secondary buttons, each with its key
  > - @req FR:reactor/actions/set.kinds
  >
  > The actions are Approve, Request changes, Comment, Answer, Assign or hand off, Autopilot, Take out of draft, and Done.
  - **FR:card.alternatives.applies** (P1): Card MUST list only the actions that apply to the PR, by the rule of `FR:reactor/board-page/act.select.applies`
  - **FR:card.alternatives.comment** (P2): `Comment` MUST open the comment box of the board on the card
    > - @req FR:reactor/board-page/act.comment.draft
  - **FR:card.alternatives.draft** (P2): Focus MUST keep the draft as the board does
- **FR:card.always** (P1): Card MUST show `Skip`, `Later`, and `Open in browser`
  - **FR:card.always.open** (P2): `Open in browser` MUST open the PR in the default browser through the host
    > - @req FR:reactor/board-page/act.open
- **FR:card.decision** (P1): Card MUST render the question set of a decision inline as the interview of the decision panel
  > - @req FR:reactor/decisions/interview
  - **FR:card.decision.single** (P1): Card MUST NOT use a second panel or a popup
  - **FR:card.decision.default** (P1): `Enter` on a decision with a recommended option MUST accept the recommended option for each question and submit
  - **FR:card.decision.edit** (P1): Card MUST keep every choice and note while the owner works
  - **FR:card.decision.complete** (P1): Card MUST NOT submit a question set that has an unanswered question
- **FR:card.followup** (P1): Card MUST show a suggested task as its brief with `Start` as the primary action and `Dismiss` as an alternative
  > - @req FR:reactor/followups/list.start
- **FR:card.nomerge** (P0): Focus MUST NOT merge, close, or take any PR out of its group on its own
  > - @req FR:reactor/board-page/act.nomerge
  - **FR:card.nomerge.actions** (P0): Focus MUST NOT offer an action that the board does not have
- **FR:card.advance** (P1): Page MUST show the next card as soon as an action is sent to the undo hold (`FR:undo`)
  - **FR:card.advance.pane** (P1): Page MUST load the next PR in the pane
  - **FR:card.advance.none** (P2): Page MUST keep the card on screen with the cause when an action cannot start

### FR:undo: Undo any action

Project Maintainer needs to move fast without fear, so that every action has a short window to take it back.

- **FR:undo.hold** (P0): Page MUST hold each action of Focus for 8 seconds before it sends it to the host
  - **FR:undo.hold.notice** (P0): Page MUST show a notice with `Undo` and a countdown while an action is held
  - **FR:undo.hold.send** (P1): Page MUST send a held action at once when the owner leaves Focus, closes the window, or picks `Send now`
- **FR:undo.back** (P1): `u` or `Undo` MUST cancel the last held action and bring its card back as the current card
  - **FR:undo.back.restore** (P1): Undo MUST restore the draft and the answers that the card held
  - **FR:undo.back.many** (P2): Page MUST hold up to 5 actions at once and undo the latest first
- **FR:undo.sent** (P1): Page MUST undo an action that reached the host the way the board does
  > - @req FR:reactor/board-page/act.mark.undo
  - **FR:undo.sent.say** (P1): Page MUST say in the notice when an action cannot be undone
- **FR:undo.error** (P1): Page MUST bring the card back with the plain cause and `Try again` when the host fails a held action

### FR:progress: See progress and how long it takes

Project Maintainer needs to see how far along they are and how long it takes, so that they can plan the time.

- **FR:progress.line** (P1): Page MUST show `n of N · ~m min left` in the header
  - **FR:progress.line.values** (P1): N MUST be the queue count, n the position, and m the effort of the cards not done
  - **FR:progress.line.live** (P2): Page MUST update the line as cards are added, done, skipped, or snoozed
- **FR:progress.bar** (P2): Page MUST show a progress bar with the same values as text for a screen reader
- **FR:progress.next** (P2): Page MUST list the next cards under `Up next (n)`, collapsed until the owner opens it
- **FR:progress.summary** (P1): Page MUST show a summary at the end of the queue with the counts done, skipped, and snoozed
  - **FR:progress.summary.time** (P1): The summary MUST show the time spent and the time saved
  - **FR:progress.summary.saved** (P2): Time saved MUST be the effort of the done cards minus the time spent, to a floor of zero
  - **FR:progress.summary.again** (P2): The summary MUST offer `Go again`, which rebuilds the queue with the skipped cards first
  - **FR:progress.summary.back** (P2): The summary MUST offer `Back to the list`
  - **FR:progress.summary.moved** (P3): The summary MUST name the repos and milestones the walkthrough moved forward

### FR:batch: Fit a walkthrough to my time

Project Maintainer needs to take only what fits in the time they have, so that a short gap still moves work forward.

- **FR:batch.choose** (P1): Page MUST offer `All`, `Quick wins only (≤2 min)`, and a time box when the owner starts Focus
  - **FR:batch.choose.box** (P1): The time box MUST offer 5, 10, 15, 30, and 60 min, as `I have 15 min`
  - **FR:batch.choose.remember** (P2): Page MUST keep the last choice and start the next walkthrough with it
- **FR:batch.quick** (P1): `Quick wins only` MUST keep the cards of at most 2 minutes of effort, in the order of `FR:order`
- **FR:batch.box** (P1): A time box MUST fill the queue in the order of `FR:order` with cards that fit the time left
  - **FR:batch.box.skip** (P1): A time box MUST skip a card that does not fit and go on with the next
  - **FR:batch.box.stop** (P1): A time box MUST stop at the box
  - **FR:batch.box.used** (P1): The effort of done cards MUST count against the box
  - **FR:batch.box.left** (P1): The progress line MUST show the time left of the cards in the queue
  - **FR:batch.box.over** (P2): Page MUST offer `Add more time` when the box ends and cards remain
- **FR:batch.rest** (P1): Page MUST count the cards that a choice leaves out in the board queue, not in the walkthrough

### FR:agent: Let an agent drive Focus

Reactor manager needs to read and run Focus through the host, so that an agent clears PRs the way the owner does.

- **FR:agent.read** (P1): Host MUST serve the Focus queue, the current card, and why it is next at `GET /api/focus`
  - **FR:agent.read.card** (P1): The current card MUST list its primary action and its alternatives, each with a stable id
  - **FR:agent.read.off** (P1): Host MUST answer `on: false` while Focus is off
- **FR:agent.act** (P1): Host MUST take a Focus command at `POST /api/focus/command`
  - **FR:agent.act.kinds** (P1): A command MUST be one of `run`, `skip`, `later`, `next`, `prev`, `undo`, `pin`, `answer`, and `exit`
  - **FR:agent.act.same** (P1): Page MUST run a command through the same path as the control it names
  - **FR:agent.act.nomerge** (P0): A command MUST NOT merge a PR
- **FR:agent.private** (P1): Host MUST keep the Focus state in memory and serve it to the page origin only
- **FR:agent.ui** (P1): Each Focus control MUST have a stable role, an accessible name, and a `data-testid`

### FR:keys: Work by keyboard

Project Maintainer needs every Focus action on the keyboard, so that a walkthrough never needs the pointer.

- **FR:keys.@keys** (P1): Interface: single keys, active while no text field has the focus and no modifier is held
- **FR:keys.accept** (P0): `Enter` MUST run the recommended action of the card
- **FR:keys.digits** (P1): The digits `1` to `4` MUST run the primary action and then the alternatives in the order on screen
  - **FR:keys.digits.decision** (P1): On a decision, the digits MUST choose the option of that number
    > - @req FR:reactor/decisions/use.keys
- **FR:keys.move** (P1): `j` or `Right` MUST show the next card and `k` or `Left` the one before
  - **FR:keys.move.safe** (P1): Moving between cards MUST NOT send an action
- **FR:keys.skip** (P1): `s` MUST run Skip, `l` Later, `o` Open in browser, and `u` Undo
- **FR:keys.steer** (P2): `n` MUST run Do this next and `p` Pin first
- **FR:keys.why** (P2): `?` MUST open the cheat sheet of Focus with the whole map
  - **FR:keys.why.pop** (P3): `w` MUST open the popover of `FR:order.why.detail`
- **FR:keys.exit** (P1): `Esc` MUST close an open menu or popover first, then leave Focus
- **FR:keys.show** (P1): Each button MUST show its key on hover and keyboard focus only

### FR:a11y: Use Focus with a screen reader and no motion

Project Maintainer needs Focus to work without sight or a pointer, so that it never blocks them.

- **FR:a11y.region** (P1): Page MUST announce each new card in a polite live region with its title, `FR:order.why` line, and position
- **FR:a11y.focus** (P1): Page MUST move the keyboard focus to the primary button of the new card
  - **FR:a11y.focus.return** (P1): Page MUST return the keyboard focus to the row of the last card when Focus ends
- **FR:a11y.labels** (P1): Each button MUST carry a name and its key in `aria-keyshortcuts`
- **FR:a11y.announce** (P1): Page MUST announce a held action, an undo, an error, and `+n new` in a live region
- **FR:a11y.contrast** (P2): Page MUST keep every text at a contrast of 4.5 to 1 in both looks
  - **FR:a11y.contrast.color** (P2): Page MUST NOT carry a meaning in color alone
- **FR:a11y.motion** (P3): Page MUST show no card transition when the system asks for reduced motion

### FR:states: Handle an empty queue and a failure

Project Maintainer needs Focus to say what is wrong and what to do, so that it never shows a blank page.

- **FR:states.empty** (P1): Page MUST show `You're clear` when nothing waits on the owner
  - **FR:states.empty.count** (P1): Page MUST show the count of PRs that Reactor works on
  - **FR:states.empty.back** (P1): Page MUST offer `Back to the list`
  - **FR:states.empty.scope** (P1): Page MUST show `Nothing here in this filter` when the selection leaves the queue empty and other PRs wait
  - **FR:states.empty.clear** (P1): Page MUST offer `Clear filter` and the count of PRs that wait elsewhere
- **FR:states.loading** (P1): Page MUST show a skeleton of the card while the first queue loads
- **FR:states.failed** (P1): Page MUST show the cause with `Try again` and `Back to the list` when the queue does not load
- **FR:states.stale** (P1): Page MUST keep the cards and show the age of the data when the read is old
  > - @req FR:reactor/board-page/state
- **FR:states.action** (P1): Page MUST keep the card and show the cause in an alert line when an action fails
  - **FR:states.action.stay** (P1): Page MUST NOT advance after a failed action
- **FR:states.pane** (P2): Page MUST show the cause on the card and keep the actions when the pane cannot load the PR
- **FR:states.offline** (P2): Page MUST hold the actions of the owner and say `Waiting for GitHub` while the host cannot reach GitHub
  - **FR:states.offline.send** (P2): Page MUST send the held actions in order when the host can reach GitHub

## Non-Functional Requirements

- **NFR:fast** (P1): Page MUST show the next card within 100 ms of an action
  - **NFR:fast.build** (P1): Page MUST build and score a queue of 1,000 PRs within 200 ms
- **NFR:safe** (P0): Focus MUST NOT send an action the owner did not pick
  - **NFR:safe.merge** (P0): Focus MUST NOT merge a PR
- **NFR:explain** (P1): Every position in the queue MUST be explainable from the score values of `FR:order.score`
- **NFR:test** (P1): A test MUST run no real session, no GitHub call, and no network
- **NFR:private** (P1): Page MUST keep no token and no PR text outside the page state

## Data Model

### FR:$focus-state: Focus state

Project Maintainer needs the walkthrough saved, so that a restart keeps their place.

- `on` (boolean) — Focus is on
- `scope` (object, optional) — `group`, `parent`, or `keys` of a walkthrough that does not cover the whole selection
- `mode` (string) — `all`, `quick`, or `box`; kept after the walkthrough ends
- `boxMinutes` (number, optional) — The time box; kept after the walkthrough ends
- `current` (string, optional) — `owner/repo#n` of the current card
- `skipped` (string[]) — PRs skipped in this walkthrough
- `snoozed` (string[]) — PRs snoozed by Focus in this walkthrough
- `done` (string[]) — PRs finished in this walkthrough
- `pinned` (string[]) — PRs kept first, at most 3
- `usedMin` (number) — Effort of the done cards, in minutes; a snoozed card adds none
- `startedAt` (string) — Start time, ISO
- `spentMs` (number) — Time in Focus
- `savedAt` (string) — Time of the last save, ISO

### FR:$focus-snapshot: Focus snapshot

Reactor manager needs one read of Focus, so that it sees what the owner sees.

- `on` (boolean) — Focus is on
- `position` (number), `total` (number), `minutesLeft` (number) — The progress line
- `queue` (object[]) — Each card: `pr`, `title`, `why`, `minutes`
- `current` (object, optional) — `pr`, `title`, `why`, `recommendation`, `primary`, and `alternatives`, each action with `id` and `label`

### FR:$focus-card: Card

Project Maintainer needs each card to carry its scores, so that the order explains itself.

- `pr` (string) — `owner/repo#n`
- `tier` (number) — 0 to 3 after aging
- `unblock` (number) — 0 to 2
- `minutes` (number) — Effort
- `why` (string) — The line of `FR:order.why`
- `action` (string) — The recommended action
- `alternatives` (string[]) — 1 to 3 actions


The primary button follows the action of the row:

| Row action | Primary button |
| ---------- | -------------- |
| `approve` | Approve |
| `publish` | Publish draft review |
| `decide` | Answer |
| `validate` | Mark live test done |
| `signoff` | Review |
| `autopilot` | Autopilot, or Take out of draft for a draft PR |

## Keyboard Map

| Key | Action |
| --- | ------ |
| Enter | Run the recommended action |
| 1 to 4 | Run the action in that place, or choose that option of a decision |
| j or Right | Next card |
| k or Left | Card before |
| s | Skip |
| l | Later |
| o | Open in browser |
| u | Undo |
| n | Do this next |
| p | Pin first |
| w | Show why |
| ? | Cheat sheet |
| Esc | Close a menu, then leave Focus |

## Architecture Constraints

- Focus reads the queue and runs the actions of the board; it adds no host call, no second scorer in the host, and no second action path
- Page scores the queue from fields the rows already carry

## External Dependencies

- None
