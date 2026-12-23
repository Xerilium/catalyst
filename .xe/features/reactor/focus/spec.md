---
id: reactor/focus
title: Reactor Focus
description: Walks the owner through the PRs that wait on them one at a time, in an explained order, with one recommended action per card.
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

- **FR:enter.@page** (P1): Interface: `<FocusView host={host} />`, which Page MUST show in place of the list area while Focus is on
  - **FR:enter.@page.pane** (P1): Page MUST keep the browser pane beside Focus, and MUST load the PR of the current card in it as `FR:reactor/board-page/keys.open` does
- **FR:enter.button** (P1): Page MUST show a primary `Focus` button at the start of the list header, with the count of cards that wait on the owner
  > - @req FR:reactor/board-page/filter.counts.same
  - **FR:enter.button.hidden** (P2): Page MUST disable the button with the line `Nothing waits on you` while the queue is empty
- **FR:enter.nav** (P1): Page MUST show a `Focus` item in the navigation, and the item MUST select while Focus is on
- **FR:enter.key** (P1): `f` on the board, with no text field focused, MUST start Focus, and the cheat sheet MUST list it
  > - @req FR:reactor/board-page/keys.help
- **FR:enter.group** (P1): Page MUST show `Focus these` in the header of the group Needs decision, and a click MUST start Focus with only the cards of that group
  - **FR:enter.group.other** (P2): Page MUST show `Focus these` in the header of each other group whose rows wait on the owner
- **FR:enter.exit** (P1): `Esc` with no text field or menu open MUST leave Focus and show the list with the focus on the row of the last card
  - **FR:enter.exit.keep** (P1): Leaving MUST keep the queue state, the position, and the held actions of `FR:undo`
- **FR:enter.resume** (P1): Page MUST save the Focus state (`FR:$focus-state`) with the page state, and a restart or a return to Focus MUST continue at the saved card when its PR still waits on the owner
  > - @req FR:reactor/board-page/keep.save
  - **FR:enter.resume.stale** (P2): Page MUST drop a saved card whose PR no longer waits on the owner, and MUST continue at the next card
  - **FR:enter.resume.reset** (P2): Page MUST offer `Start over` in the progress menu, which clears the skips, the snoozes made by Focus, and the counts of the walkthrough

### FR:queue: Show only what waits on me

Project Maintainer needs the queue to hold the PRs whose next move is theirs, in the scope they picked, so that they never see work that Reactor does.

- **FR:queue.set** (P0): Page MUST put a PR in the queue only while its group is one of the leaves that wait on the owner: Draft review, Publish draft review, Recommend: Approve, Recommend: Request changes, Needs decision (with its follow-ups), Needs live test, and the four Needs Autopilot leaves
  > - @req FR:reactor/queue/groups.tree.needs
  - **FR:queue.set.never** (P0): Page MUST NOT put a PR in the queue while it is in Queued for AI, Paused, Snoozed, My WIP, or Waiting on others
  - **FR:queue.set.group** (P1): Page MUST read the group of a pinned PR from `detail.pinnedFrom`
- **FR:queue.scope** (P1): Page MUST apply the collection, repo, milestone, and search selection of the board to the queue, and MUST ignore the Needs me lens
  > - @req FR:reactor/board-page/filter.combine
  - **FR:queue.scope.change** (P1): Page MUST rebuild the queue when the owner changes the selection, and MUST keep the current card when it still fits
  - **FR:queue.scope.label** (P1): Page MUST name the selection in force in the header of Focus, with a clear button
- **FR:queue.cross** (P1): Page MUST draw the queue from every repo and group in the selection, with no repo or group walked on its own
- **FR:queue.live** (P1): Page MUST add a PR to the queue when it starts to wait on the owner, and MUST remove one that stops
  - **FR:queue.live.chip** (P1): Page MUST show added PRs as a chip `+n new` in the header, and a click MUST fold them into the queue at their scored place
  - **FR:queue.live.calm** (P0): Page MUST NOT change the card, its draft, its answer, or its recommended action while the owner works on it, whatever a sweep or a notice reads
  - **FR:queue.live.gone** (P1): Page MUST mark the card `This PR changed` with its new state when its PR stops waiting on the owner while shown, and MUST keep it until the owner moves on
- **FR:queue.notify** (P1): Page MUST hold the notices of Reactor that name a PR in the queue out of the way while a card is open, and MUST show them in the tray (`FR:reactor/board-page/notify`) as usual after the walkthrough

### FR:order: Do the right thing next

Project Maintainer needs the order to move work forward in every repo, not only the nearest or the easiest, and to be able to read why a card is next.

- **FR:order.score** (P0): Page MUST order the queue by tier, then by unblock value, then by effort, and MUST give every card the three values
  - **FR:order.score.tier** (P0): Tier MUST be the lowest number of these: `0` for Release: Blocker, a milestone past due or due within 3 days, or a due date past; `1` for Release: Priority or a milestone due within 14 days; `2` for Release: Stretch or a later milestone; `3` for none
    > - @req FR:reactor/queue/rows.fields.importance
    > - @req FR:reactor/queue/rows.milestone
  - **FR:order.score.unblock** (P1): Unblock value MUST be `2` when the action lets an Autopilot PR merge, `1` when another open PR is stacked on the PR or names it as blocked by it, and `0` otherwise
  - **FR:order.score.effort** (P1): Effort MUST be the owner minutes of the PR, with the minutes of a decision set to the count of its questions times 1, and a decision with a recommended option capped at 1
    > - @req FR:reactor/queue/policy.minutes
  - **FR:order.score.age** (P1): Page MUST lower the tier of a card by one for each 3 days it has waited on the owner, to a floor of `0`, so that no tier starves
- **FR:order.mix** (P1): Page MUST NOT place more than 2 cards of one repo in a row while a card of another repo with the same tier waits
- **FR:order.quick** (P1): Page MUST place the cards that need one click, such as an approve with a clear verdict or a decision with a recommended default, before other cards of the same tier and unblock value
- **FR:order.stable** (P1): Page MUST score the queue when it builds and when the owner moves to the next card, and MUST NOT reorder cards behind the owner at any other time
- **FR:order.why** (P0): Card MUST show one line of at most 8 words that says why it is next, from its tier, its unblock value, its action, and its minutes, such as `Release 1.2 · approve-ready · 1 min`
  - **FR:order.why.parts** (P1): The line MUST name the Release label or the milestone for tiers 0 to 2, `unblocks Autopilot` or `unblocks #n` for unblock value, and the minutes
  - **FR:order.why.detail** (P2): Card MUST show the three values and the age in a popover on the line, opened by `?`
- **FR:order.steer** (P1): Page MUST let the owner steer the order with these controls, each also by key (`FR:keys`)
  - **FR:order.steer.skip** (P1): `Skip` MUST move the card to the end of the walkthrough and count it as skipped
  - **FR:order.steer.later** (P1): `Later` MUST snooze the PR with the board snooze and open the picker of times, and MUST count it as snoozed
    > - @req FR:reactor/actions/set.kinds
  - **FR:order.steer.next** (P1): `Do this next` on a card of the queue MUST move it to the place after the current card
  - **FR:order.steer.pin** (P2): `Pin first` MUST keep a card first in the queue until the owner finishes or releases it, and the queue MUST list at most 3 pinned cards
  - **FR:order.steer.drag** (P3): The queue strip MUST let the owner reorder the next 5 cards by drag and by keyboard

### FR:card: Decide each PR on one card

Project Maintainer needs the card to say what the PR is, why it is theirs, and what to do, so that most cards take one action.

- **FR:card.content** (P0): Card MUST show the PR title, repo, and number, why the PR is the owner's, the line of `FR:order.why`, and a one-line AI recommendation
  > - @req FR:reactor/queue/list.reason
  - **FR:card.content.nolines** (P1): Card MUST show `No recommendation yet` and keep the recommended action to `Review` when no recommendation exists
- **FR:card.primary** (P0): Card MUST show the recommended action as one large primary button with its key, and MUST show no other primary button
  > - @req FR:reactor/queue/list.action.set
  - **FR:card.primary.map** (P1): The recommended action MUST follow the action of the row: `approve` as Approve, `publish` as Publish draft review, `decide` as Answer, `validate` as Mark live test done, `signoff` as Review, and `autopilot` as Autopilot or Take out of draft for a draft PR
  - **FR:card.primary.confirm** (P1): A card MUST ask for no confirm dialog, and MUST rely on `FR:undo`
    > - @req FR:reactor/board-page/act.now.approve
- **FR:card.alternatives** (P1): Card MUST show 1 to 3 alternative actions as secondary buttons, each with its key, from these owner actions: Approve, Request changes, Comment, Answer, Assign or hand off, Autopilot, Take out of draft, and Done
  > - @req FR:reactor/actions/set.kinds
  - **FR:card.alternatives.applies** (P1): Card MUST list only the actions that apply to the PR, by the rule of `FR:reactor/board-page/act.select.applies`
  - **FR:card.alternatives.comment** (P2): `Comment` MUST open the comment box of the board on the card, and Focus MUST keep the draft as the board does
    > - @req FR:reactor/board-page/act.comment.draft
- **FR:card.always** (P1): Card MUST show `Skip`, `Later`, and `Open in browser` on every card
  - **FR:card.always.open** (P2): `Open in browser` MUST open the PR in the default browser through the host
    > - @req FR:reactor/board-page/act.open
- **FR:card.decision** (P1): Card MUST render the question set of a decision inline as the interview of the decision panel, and MUST use no second panel and no popup
  > - @req FR:reactor/decisions/interview
  - **FR:card.decision.default** (P1): `Enter` on a decision with a recommended option MUST accept the recommended option for each question and submit
  - **FR:card.decision.edit** (P1): Card MUST keep every choice and note while the owner works, and MUST NOT submit a question set that has an unanswered question
- **FR:card.followup** (P1): Card MUST show a follow-up as its brief with `Start` as the primary action and `Dismiss` as an alternative
  > - @req FR:reactor/followups/list.start
- **FR:card.nomerge** (P0): Focus MUST NOT merge, close, or take any PR out of its group on its own, and MUST offer no action that the board does not have
  > - @req FR:reactor/board-page/act.nomerge
- **FR:card.advance** (P1): Page MUST show the next card as soon as an action is sent to the undo hold (`FR:undo`), and MUST load the next PR in the pane
  - **FR:card.advance.none** (P2): Page MUST keep the card on screen with the cause when an action cannot start

### FR:undo: Undo any action

Project Maintainer needs to move fast without fear so that every action has a short window to take it back.

- **FR:undo.hold** (P0): Page MUST hold each action of Focus for 8 seconds before it sends it to the host, and MUST show a notice with `Undo` and a countdown while the action is held
  - **FR:undo.hold.send** (P1): Page MUST send a held action at once when the owner leaves Focus, closes the window, or picks `Send now`
- **FR:undo.back** (P1): `u` or `Undo` MUST cancel the last held action, bring its card back as the current card, and restore the draft and the answers that it held
  - **FR:undo.back.many** (P2): Page MUST hold up to 5 actions at once and undo the latest first
- **FR:undo.sent** (P1): Page MUST undo an action that reached the host the way the board does, and MUST say in the notice when an action cannot be undone
  > - @req FR:reactor/board-page/act.mark.undo
- **FR:undo.error** (P1): Page MUST bring the card back with the plain cause and `Try again` when the host fails a held action

### FR:progress: See progress and how long it takes

Project Maintainer needs to see how far along they are and how long it takes, so that they can plan the time.

- **FR:progress.line** (P1): Page MUST show `n of N · ~m min left` in the header, with N the count of the queue, n the position, and m the sum of the effort of the cards not done
  - **FR:progress.line.live** (P2): Page MUST update the line as cards are added, done, skipped, or snoozed
- **FR:progress.bar** (P2): Page MUST show a progress bar with the same values as text for a screen reader
- **FR:progress.next** (P2): Page MUST show the titles of the next 3 cards in a strip with their lines of `FR:order.why`
- **FR:progress.summary** (P1): Page MUST show a summary at the end of the queue with the counts done, skipped, and snoozed, the time spent, and the time saved
  - **FR:progress.summary.saved** (P2): Time saved MUST be the sum of the effort of the done cards minus the time spent on them, and never below zero
  - **FR:progress.summary.again** (P2): The summary MUST offer `Go again`, which rebuilds the queue with the skipped cards first, and `Back to the list`
  - **FR:progress.summary.moved** (P3): The summary MUST name the repos and milestones the walkthrough moved forward

### FR:batch: Fit a walkthrough to my time

Project Maintainer needs to take only what fits in the time they have so that a short gap still moves work forward.

- **FR:batch.choose** (P1): Page MUST offer these choices when the owner starts Focus: `All`, `Quick wins only (≤2 min)`, and a time box (`I have 15 min`) with 5, 10, 15, 30, and 60 min
  - **FR:batch.choose.remember** (P2): Page MUST keep the last choice and offer it first
- **FR:batch.quick** (P1): `Quick wins only` MUST keep the cards of at most 2 minutes of effort, in the order of `FR:order`
- **FR:batch.box** (P1): A time box MUST fill the queue in the order of `FR:order` with the cards whose effort fits in the time left, MUST skip a card that does not fit, and MUST stop at the box
  - **FR:batch.box.over** (P2): Page MUST offer `Add more time` when the box ends and cards remain
- **FR:batch.rest** (P1): Page MUST keep the cards that a choice leaves out in the queue count of the board and out of the walkthrough

### FR:keys: Work by keyboard

Project Maintainer needs every Focus action on the keyboard so that a walkthrough never needs the pointer.

- **FR:keys.@keys** (P1): Interface: single keys, active while no text field has the focus and no modifier is held
- **FR:keys.accept** (P0): `Enter` MUST run the recommended action of the card
- **FR:keys.digits** (P1): The digits `1` to `4` MUST run the primary action and then the alternatives in the order on screen, and on a decision MUST choose the option of that number
  > - @req FR:reactor/decisions/use.keys
- **FR:keys.move** (P1): `j` or `Right` MUST show the next card, `k` or `Left` MUST show the one before, and neither MUST send an action
- **FR:keys.skip** (P1): `s` MUST run Skip, `l` MUST run Later, `o` MUST run Open in browser, and `u` MUST run Undo
- **FR:keys.steer** (P2): `n` MUST run Do this next, and `p` MUST run Pin first
- **FR:keys.why** (P3): `?` MUST open the cheat sheet of Focus with the whole map, and `w` MUST open the popover of `FR:order.why.detail`
- **FR:keys.exit** (P1): `Esc` MUST close an open menu or popover first, then leave Focus
- **FR:keys.show** (P1): Each button MUST show its key

### FR:a11y: Use Focus with a screen reader and no motion

Project Maintainer needs Focus to work without sight or a pointer so that it never blocks them.

- **FR:a11y.region** (P1): Page MUST announce each new card in a polite live region with the title, the line of `FR:order.why`, and the position
- **FR:a11y.focus** (P1): Page MUST move the keyboard focus to the primary button of the new card, and MUST return it to the row of the last card when Focus ends
- **FR:a11y.labels** (P1): Each button MUST carry a name and its key in `aria-keyshortcuts`
- **FR:a11y.announce** (P1): Page MUST announce a held action, an undo, an error, and `+n new` in a live region
- **FR:a11y.contrast** (P2): Page MUST keep every text at a contrast of 4.5 to 1 in both looks, and MUST NOT carry a meaning in color alone
- **FR:a11y.motion** (P3): Page MUST show no card transition when the system asks for reduced motion

### FR:states: Handle an empty queue and a failure

Project Maintainer needs Focus to say what is wrong and what to do so that it never shows a blank page.

- **FR:states.empty** (P1): Page MUST show `You're clear` and the count of PRs that Reactor works on when nothing waits on the owner, with `Back to the list`
  - **FR:states.empty.scope** (P1): Page MUST show `Nothing here in this filter` and the count that wait elsewhere, with `Clear filter`, when the selection leaves the queue empty and other PRs wait
- **FR:states.loading** (P1): Page MUST show a skeleton of the card while the first queue loads
- **FR:states.failed** (P1): Page MUST show the cause with `Try again` and `Back to the list` when the queue does not load
- **FR:states.stale** (P1): Page MUST show the age of the data and keep the cards when the read is old, as the board does
  > - @req FR:reactor/board-page/state
- **FR:states.action** (P1): Page MUST keep the card and show the cause in an alert line when an action fails, and MUST NOT advance
- **FR:states.pane** (P2): Page MUST show the cause on the card, and keep the actions, when the pane cannot load the PR
- **FR:states.offline** (P2): Page MUST hold the actions of the owner and say `Waiting for GitHub` while the host cannot reach GitHub, and MUST send them in order when it can

## Non-Functional Requirements

- **NFR:fast** (P1): Page MUST show the next card within 100 ms of an action, and build and score a queue of 1,000 PRs within 200 ms
- **NFR:safe** (P0): Focus MUST NOT send an action the owner did not pick, and MUST NOT merge a PR
- **NFR:explain** (P1): Every position in the queue MUST be explainable from the score values of `FR:order.score`
- **NFR:test** (P1): A test MUST run no real session, no GitHub call, and no network
- **NFR:private** (P1): Page MUST keep no token and no PR text outside the page state

## Data Model

### FR:$focus-state: Focus state

- `on` (boolean) — Focus is on
- `mode` (string) — `all`, `quick`, or `box`
- `boxMinutes` (number, optional) — The time box
- `current` (string, optional) — `owner/repo#n` of the current card
- `skipped` (string[]) — PRs skipped in this walkthrough
- `snoozed` (string[]) — PRs snoozed by Focus in this walkthrough
- `done` (string[]) — PRs finished in this walkthrough
- `pinned` (string[]) — PRs kept first, at most 3
- `startedAt` (string) — Start time, ISO
- `spentMs` (number) — Time in Focus

### FR:$focus-card: Card

- `pr` (string) — `owner/repo#n`
- `tier` (number) — 0 to 3 after aging
- `unblock` (number) — 0 to 2
- `minutes` (number) — Effort
- `why` (string) — The line of `FR:order.why`
- `action` (string) — The recommended action
- `alternatives` (string[]) — 1 to 3 actions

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
