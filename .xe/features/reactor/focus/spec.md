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
- **FR:enter.button** (P1): Page MUST show `Focus (n)` with the card count of the current filter as the first command of the command bar
  > - @req FR:reactor/board-page/filter.counts.same
  - **FR:enter.button.scope** (P1): The primary part MUST start a walkthrough of the current filter
  - **FR:enter.button.place** (P1): The button MUST come before `Refresh list`
  - **FR:enter.button.primary** (P1): The button MUST use the primary color
  - **FR:enter.button.count** (P1): The count MUST sit inside the label, not in a separate chip
  - **FR:enter.button.menu** (P1): The button menu MUST list each other set that a walkthrough can cover, with its card count and one line that says what it covers
  - **FR:enter.button.leave** (P1): The button MUST read `Leave focus` with a close icon while Focus is on
  - **FR:enter.button.leave.plain** (P1): `Leave focus` MUST be one command with the same shape as the other commands, and not part of a split button
  - **FR:enter.button.leave.danger** (P1): `Leave focus` MUST use the destructive red color
  - **FR:enter.button.hidden** (P2): Page MUST disable the button and say `Nothing waits on you` in its tooltip while the queue is empty
- **FR:pre** (P1): Page MUST ask the owner what to include before Focus starts, when the view offers a choice
  - **FR:pre.base** (P0): The dialog MUST start with exactly the PRs of the current view, and its default count MUST equal the count on the `Focus (n)` button
  - **FR:pre.base.pinned** (P1): The view MUST NOT hold a pinned PR unless the view is Pinned, where the pinned PRs are the base
  - **FR:pre.kpis** (P1): The dialog MUST show one line with the PR count, the files, the lines, and the spec lines changed, and update it as the owner ticks boxes
  - **FR:pre.scroll** (P1): When the list of boxes is taller than the dialog allows, it MUST scroll with the keyboard and show a fade under its last visible row while more rows wait below it
  - **FR:pre.pinned** (P2): The dialog MUST offer `Include pinned (n)`, off by default, only when pinned PRs exist and the view is not Pinned
  - **FR:pre.milestone** (P1): The dialog MUST offer `Include {alias} {milestone}`, on by default, for each repo and milestone pair that has PRs in the view
  - **FR:pre.alias** (P1): Each repo in the dialog MUST show its alias, and never its real name
  - **FR:pre.nomilestone** (P2): The dialog MUST offer `Include PRs with no milestone (n)` only when a milestone row shows and such PRs add to the set
  - **FR:pre.other** (P2): The dialog MUST offer `Include other {alias} PRs (n)`, off by default, for each repo of the view that has more PRs with a milestone outside the view
  - **FR:pre.repos** (P2): The dialog MUST offer `Include all repos (n)`, off by default, that adds the PRs of every other repo, and covers the per-repo `other` rows while on
  - **FR:pre.scope** (P0): The dialog MUST list only the repos and milestones of the current view, and never those of another collection
  - **FR:pre.order** (P2): The dialog MUST list its options in this order: `Include pinned`, the milestone rows, `Include PRs with no milestone`, the `Include other {alias} PRs` rows, then `Include all repos`
  - **FR:pre.start** (P1): The primary button MUST read `Start focus (n)`, where n is the live count of the chosen cards
  - **FR:pre.skip** (P2): Page MUST start Focus at once when the view offers no choice
  - **FR:pre.milestone.none** (P1): Page MUST NOT open the dialog when one milestone is in the view
- ~~**FR:enter.key**~~: [deprecated: FR:enter.button] `f` on the board, with no text field focused, MUST start Focus
  - ~~**FR:enter.key.help**~~: [deprecated: FR:enter.button] The cheat sheet MUST list `f`
    > - @req FR:reactor/board-page/keys.sheet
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
  - **FR:enter.resume.reset** (P2): Page MUST offer `Start over` as a command of the command bar of Focus
  - **FR:enter.resume.clear** (P2): `Start over` MUST clear the skips, the snoozes, the pins, and the counts of the walkthrough

### FR:queue: Show only what waits on me

Project Maintainer needs the queue to hold the PRs whose next move is theirs, in the scope they picked, so that they never see work that Reactor does.

- **FR:queue.set** (P0): Page MUST queue a PR only while its group is a leaf that waits on the owner
  > - @req FR:reactor/queue/groups.tree.needs
  >
  > The leaves are Draft review, Publish draft review, Recommend: Approve, Recommend: Request changes, Needs decision with its suggested tasks, Needs live test, and the four Needs Autopilot leaves.
  - **FR:queue.set.never** (P0): Page MUST NOT queue a PR from Queued for AI, Paused, Snoozed, Your work in progress, or Waiting on others
  - **FR:queue.set.stalled** (P1): Page MUST queue a stalled PR as the step `Assign to AI`
  - **FR:queue.set.group** (P1): Page MUST read the group of a pinned PR from `detail.pinnedFrom`
- **FR:queue.one** (P0): The Focus button, each group count, the dialog count, and the cards served MUST come from one list, and one start MUST serve every card of it. A question that waits MUST be in that list, whatever else runs on the PR; a question with fewer than two options MUST NOT
  - **FR:queue.one.pre** (P1): The dialog MUST list what Focus will ask, one line each, items that are not PRs too
- **FR:card.task** (P1): A suggested task card MUST name the target repo, say `Suggested task` once and its title once, show a two-line summary with the brief under `Details`, and MUST show no PR number and no agent
  - **FR:card.task.key** (P1): Page MUST key a suggested task card as `followup:{id}`, so two tasks of one repo are two cards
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
  - **FR:queue.live.gone** (P1): Page MUST resolve a shown step when its PR stops needing the owner, from any surface
  - **FR:queue.live.gone.outcome** (P1): Page MUST name the true outcome of the step in one quiet line in the report
  - **FR:queue.live.gone.advance** (P1): Page MUST advance to the next step after a short pause, with one note on that card
    - **FR:queue.live.gone.advance.note** (P1): The note MUST name the PR it is about as the last card, so it does not read as a fact of the card below it
  - **FR:queue.live.gone.undo** (P1): Page MUST return to the step with the reason when the PR needs the owner again within 5 seconds
  - **FR:queue.live.agent** (P1): Page MUST show `Queued` or `Working` on a step while an agent run on its PR is queued or running, and the step MUST move on by itself when the PR stops needing the owner
    > - @req FR:reactor/sweep-driver/queue.reason.each
  - **FR:queue.live.keep** (P1): Page MUST keep a step whose PR only refreshed, and show a small `Updated` chip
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
- **FR:order.waits** (P1): Page MUST NOT order a card before the card of a PR it waits on, except a card the owner pinned or chose as next
- **FR:order.stable** (P1): Page MUST score the queue when it builds and when the owner moves to the next card
  - **FR:order.stable.calm** (P1): Page MUST NOT reorder cards behind the owner at any other time
- **FR:order.why** (P0): Card MUST show one line of at most 8 words that says why it is next
  - **FR:order.why.parts** (P1): The line MUST name the Release label or the milestone for tiers 0 to 2
  - **FR:order.why.unblock** (P1): The line MUST name `unblocks Autopilot` or `unblocks #n` for an unblock value
  - **FR:order.why.minutes** (P1): The line MUST end with the minutes
  - **FR:order.why.detail** (P2): Card MUST show the three values and the age in a popover on the line
- **FR:order.steer** (P1): Page MUST let the owner steer the order with the controls below, each with no single-key shortcut (`FR:keys.mod`)
  - **FR:order.steer.skip** (P1): `Skip` MUST leave the card out of the walkthrough and count it as skipped
  - **FR:order.steer.later** (P1): `Snooze` MUST snooze the PR with the board snooze and count it as snoozed
    > - @req FR:reactor/actions/set.kinds
  - **FR:order.steer.next** (P1): `Do this next` on a card of the queue MUST move it to the place after the current card
  - **FR:order.steer.drag** (P3): The queue strip MUST let the owner reorder the next 5 cards by drag and by keyboard

### FR:view: Read one calm card

Project Maintainer needs a quiet card with one clear question or action, so that Focus never feels noisy.

- **FR:view.header** (P1): The top bar MUST be the header of Focus, with `Focus: {view}` as its title
- **FR:view.scope** (P1): The top bar MUST show the scope as one compact control with the card count
- ~~**FR:view.alt**~~: [deprecated: FR:card.alternatives] Card showed the alternative actions in a quiet secondary row
- ~~**FR:view.skip**~~: [deprecated: FR:card.always] Card showed `Skip` and `Later` as quiet text buttons
  - **FR:view.header.sub** (P1): The top bar MUST show `n of m questions` where the PR count shows on the board
  - **FR:view.header.cleared** (P1): The top bar MUST show `n of m cleared` while one milestone is in scope
  - **FR:view.header.one** (P1): The top bar MUST show `1 question` when one card remains, and never `1 of 1`
  - **FR:view.header.back** (P2): The top bar of Settings and Monitoring MUST show no Focus command, scope menu, or key help while Focus is on
  - **FR:view.header.time** (P1): The top bar MUST show `~n min left` where the updated time shows on the board, and `~n h left` (one decimal when under 10) once the time passes 90 minutes
  - **FR:view.header.sum** (P0): The minutes left MUST equal the sum of the minutes of the current card and the cards after it
- **FR:view.exit** (P0): The top bar MUST NOT show a close button, because `Leave focus` and `Esc` leave Focus
- **FR:view.keys** (P1): The top bar MUST show a shortcuts icon that opens a dialog with the key map
  - **FR:view.keys.hint** (P2): Page MUST NOT show the key of a button, on the button or in its tooltip; the Focus shortcuts live in the shortcuts sheet only
- **FR:view.dim** (P1): Page MUST dim the navigation, the top bar, and the browser pane while Focus is on, and keep them usable
- **FR:view.margin** (P2): Page MUST keep a top margin above the card
- **FR:view.commands** (P1): The command bar MUST hold the commands of Focus while Focus is on, and not the board commands
  - **FR:view.commands.show** (P1): The command bar MUST offer a `Show all` time filter that lists only options that change the set
  - **FR:view.commands.one** (P2): The `Show all` filter MUST be disabled when only one option remains
  - **FR:view.commands.over** (P2): The command bar MUST offer `Start over` while the walkthrough holds progress
  - **FR:view.commands.icon** (P1): Each command of a command bar MUST show an icon
  - **FR:view.commands.why** (P1): Each disabled command MUST carry a tooltip that says why
- **FR:view.text** (P0): Page MUST derive each line of the card from structured fields, never from joined labels
  - **FR:view.text.plain** (P1): Card MUST show no emoji, variation mark, or shortcode

### FR:layout: Lay out the card from top to bottom

Project Maintainer needs the card in a fixed order, so that the eye lands on the title and then on the question.

- **FR:layout.ref** (P1): Card MUST show the repo and the number before the title as a link to the PR that looks plain until hover
  - **FR:layout.ref.labels** (P2): Card MUST show the labels of the PR as subdued pills to the right of the number
  - **FR:layout.ref.milestone** (P2): Card MUST show the milestone with a signpost icon to the right of the labels
  - **FR:layout.ref.plain** (P2): The number MUST NOT start with `#`
  - **FR:layout.ref.pane** (P1): The link MUST open the PR in the browser pane of the app, and not in the external browser
  - **FR:layout.ref.gap** (P2): The space above the title MUST equal the space below it
- **FR:layout.title** (P0): Card MUST show the title as the largest text of the card, in a heading
- **FR:layout.edge** (P2): Card MUST start the crumb, title, status, question, and actions at the same left edge
- **FR:layout.context** (P1): Card MUST show the context of the PR as subdued text under the title, with no icon and no emoji
  - **FR:layout.context.tier** (P1): Card MUST NOT use the word `tier`
  - **FR:layout.context.due** (P1): The milestone of a card MUST show with its due date and days left, as the due chip words it, in every mode; the card MUST show the name alone when the milestone has no due date, or when the Focus header already shows that date
  - **FR:layout.context.review** (P1): The context of a PR with no approval in `Pending review` MUST say `Not approved yet` in place of the group name
  - **FR:layout.context.state** (P1): The status line MUST show the state and no milestone, and MUST NOT repeat the minutes of `FR:order.why`
- **FR:layout.unblocks** (P2): Card MUST show `Unblocks n PRs` last in the context as a collapsed section with a right-aligned chevron
  - **FR:layout.unblocks.list** (P2): The open section MUST list `#number title` one per line, with an ellipsis, a tooltip, and no link
- **FR:layout.question** (P0): Card MUST show the question of the AI as a heading, with its description and its options below
  - **FR:layout.question.multi** (P1): Card MUST show options as checkboxes when more than one can apply, and as radio buttons when one applies
  - **FR:layout.question.fit** (P0): Options MUST fit the width of the card
  - **FR:layout.question.short** (P2): Card MUST clamp a long question heading to two lines and show the full text in a tooltip
  - **FR:layout.question.note** (P2): Card MUST show one note field only after the owner selects `Add a note`
  - **FR:layout.question.options** (P1): Each option MUST show one plain sentence of consequence, with no prefix and no key hint
  - **FR:layout.question.plain** (P1): Card MUST say the action in plain words as its heading when the PR has no question
    - **FR:layout.question.plain.autopilot** (P1): A card whose primary button turns on Autopilot MUST say in one line what Autopilot does
      - **FR:layout.question.plain.autopilot.draft** (P1): The card of a draft PR of the owner MUST be headed `Review and Autopilot`, then one line: an AI summary of what the PR does, the changed spec and code lines, and whether tests are included and passing
        - **FR:layout.question.plain.autopilot.draft.cache** (P1): Host MUST write the summary once for each head commit with the cheapest model, and the card MUST show the facts alone when AI is unavailable
        - **FR:layout.question.plain.autopilot.draft.author** (P0): A card MUST offer Autopilot only on a PR of the owner and Approve only on a PR of someone else
  - **FR:layout.question.none** (P0): Card MUST NOT show `No recommendation yet`
- **FR:layout.more** (P2): Card MUST show a collapsed `More context` block with the deep context of the PR below the question
- **FR:layout.actions** (P0): Card MUST show at most one primary button, two secondary buttons, and an overflow menu
  - **FR:layout.actions.one** (P0): Every card MUST show all its actions in one row, the primary first, the send button of a reply or a choice included, with no other content between them
  - **FR:layout.actions.valid** (P0): Card MUST offer only the actions that are valid for the PR
  - **FR:layout.actions.question** (P1): Card MUST take the options of a targeted question from the question, and not from the PR actions
  - **FR:layout.actions.skip** (P0): `Skip` MUST be the last secondary button, and always sit in the same place
  - **FR:layout.actions.done** (P1): `Done` MUST sit in the overflow menu, and not beside the primary button
  - **FR:layout.actions.snooze** (P1): `Snooze` MUST always be valid, with the snooze choices of the board
- **FR:layout.agent** (P2): Card MUST show the presence of the agent, and its chat, inline in the card
- **FR:layout.skip.end** (P0): `Skip` on the last card MUST show the summary, and not restart the walkthrough

### FR:review: Review a PR that asks no question

Project Maintainer needs a short AI review on a card with no question, so that a PR without a decision still takes one look.

- **FR:review.kind** (P0): Card MUST show a review card, with no options, for a PR that has no AI question
- **FR:review.verdict** (P0): The heading of a review card MUST be one line that names the verdict of the AI
  - **FR:review.verdict.words** (P1): The line MUST read `AI recommends approving`, `AI recommends requesting changes`, or `AI suggests a discussion`
- **FR:review.brief** (P0): Card MUST show the brief of the AI as the body under the heading
- **FR:review.concerns** (P1): Card MUST list the top 3 concerns, each with its file and line pointer in its text
  - **FR:review.concerns.more** (P1): Card MUST show `+n more concerns` as quiet text with no control when the PR has more
- **FR:review.size** (P2): The status line MUST show the files, added, and deleted lines of the PR
- **FR:review.primary** (P0): The primary button MUST follow the verdict, from the valid actions of the PR
  - **FR:review.primary.exclusive** (P0): A card MUST show Approve and Request changes only on the PR of someone else, and Autopilot only on the PR of the owner, with no button, label, or action that joins them
  - ~~**FR:review.primary.combo**~~: [deprecated: FR:review.primary.exclusive] An approving verdict showed `Approve + Autopilot`
  - ~~**FR:review.preparing**~~: [deprecated: FR:review.kind] Card showed `Preparing review` with a spinner while the AI review was not done
- **FR:review.autopilot** (P2): Card MUST say `Add Autopilot to this PR` as its heading, and `Autopilot` as its only primary button, when the ask is Autopilot
- **FR:review.fix** (P1): Card MUST run the route or link of a Reactor fix from its primary button
  - **FR:review.fix.stay** (P1): A fix button that only opens a page MUST keep the card in the walkthrough
- **FR:card.decision** (P1): The card of a decision MUST read as the decision: the heading is the question itself (never `Answer the question`), the text under it is the context that explains the question and its options, and a decision may hold any number of questions
  - **FR:card.decision.answers** (P1): Each option of a question MUST be a radio, or a checkbox when many apply, and one confirm button MUST send the answer; a question with no options, or with free text allowed, MUST show a text box whose reply goes to the agent; a decision with several questions MUST send all its answers together with one button
  - **FR:card.decision.details** (P2): The facts strip of `FR:review.facts` MUST sit in a collapsed `Details` section after the action row
  - **FR:card.decision.shared** (P1): Card MUST show its questions through the shared question card of the chat, `FR:reactor/chat/ask.card`, one at a time
  - **FR:card.decision.key** (P1): Card MUST start a new question card for each PR and question set

### FR:card: Decide each PR on one card

Project Maintainer needs the card to say what the PR is, why it is theirs, and what to do, so that most cards take one action.

- **FR:card.content** (P0): Card MUST show the PR title, repo, and number, and why the PR is the owner's
  > - @req FR:reactor/queue/list.reason
  - **FR:card.content.why** (P0): Card MUST show the line of `FR:order.why` and a one-line AI recommendation
- **FR:card.primary** (P0): Card MUST show the recommended action as one large primary button
  > - @req FR:reactor/queue/list.action.set
  - **FR:card.primary.one** (P0): Card MUST show no other primary button
  - **FR:card.primary.map** (P1): The recommended action MUST follow the action of the row, as the table of the data model maps
  - **FR:card.primary.confirm** (P1): A card MUST NOT ask for a confirm dialog
  - **FR:card.primary.draft** (P1): The primary button of a draft PR MUST be `Turn on Autopilot` where the host offers it, and `Take out of draft` MUST sit in the overflow menu
    > - @req FR:reactor/board-page/act.now.approve
- **FR:card.alternatives** (P1): Card MUST show 1 to 3 alternative actions as secondary buttons
  > - @req FR:reactor/actions/set.kinds
  >
  > The actions are Approve, Request changes, Comment, Answer, Assign or hand off, Autopilot, Take out of draft, and Done.
  - **FR:card.alternatives.applies** (P1): Card MUST list only the actions that apply to the PR, by the rule of `FR:reactor/board-page/act.select.applies`
  - **FR:card.alternatives.comment** (P2): `Comment` MUST open the comment box of the board on the card
    > - @req FR:reactor/board-page/act.comment.draft
  - **FR:card.alternatives.draft** (P2): Focus MUST keep the draft as the board does
- **FR:card.always** (P1): Card MUST show `Skip` and `Snooze`
- **FR:card.decision.inline** (P1): Card MUST render the question set of a decision inline as the interview of the decision panel
  > - @req FR:reactor/decisions/interview
  - **FR:card.decision.single** (P1): Card MUST NOT use a second panel or a popup
  - **FR:card.decision.default** (P1): `Cmd+Enter` or `Ctrl+Enter` on a decision with a recommended option MUST accept the recommended option for each question and submit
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

### FR:back: Go back to a card

Project Maintainer needs to return to a card that left the screen, so that a stray press never loses the PR under review.

- **FR:back.show** (P0): Page MUST show Skip, and Back whenever there is a card to return to, as right and left chevrons around the progress track of every card, and Back as a button on the end summary
  - **FR:back.show.word** (P1): The Skip control MUST show the word `Skip`
- **FR:back.history** (P0): `Back` MUST return to the card shown before, after Skip, Snooze, an action, a move, or an automatic advance, and each further `Back` MUST go one card further
- **FR:back.unskip** (P1): `Back` to a skipped card MUST take the skip off it
- **FR:back.held** (P0): `Back` to a card whose action is held and not sent MUST cancel the action as Undo does, and the card MUST say so
- **FR:back.sent** (P0): `Back` to a card whose action was sent, or whose PR no longer needs the owner, MUST open that PR in the pane and say why the card is not back

### FR:undo: Undo any action

Project Maintainer needs to move fast without fear, so that every action has a short window to take it back.

- **FR:undo.hold** (P0): Page MUST hold each action of Focus for 8 seconds before it sends it to the host
  - **FR:undo.hold.answer** (P0): Page MUST hold the answer of a question card too, and MUST NOT post it before the hold ends
  - **FR:undo.hold.notice** (P0): Page MUST show a notice with `Undo` and a countdown while an action is held
    - **FR:undo.hold.notice.overlay** (P1): The notice MUST sit over the bottom of the view, and MUST NOT move the card when it shows or leaves
    - **FR:undo.hold.notice.count** (P1): The countdown MUST show the seconds left, and Page MUST announce the held action once, not at each second
  - **FR:undo.hold.one** (P1): Page MUST show one notice for all held actions, naming the newest and the count of those waiting behind it, so the card does not move down with each step
  - ~~**FR:undo.hold.send**~~: [deprecated: FR:undo.hold.keep] (P1): Page MUST send a held action at once when the owner leaves Focus, closes the window, or picks `Send now`
  - **FR:undo.hold.keep** (P1): Page MUST keep a held action and its timer when the owner leaves Focus
    - **FR:undo.hold.keep.notice** (P1): Page MUST show the same notice, with `Undo` and `Send now`, on the board while an action is held
    - **FR:undo.hold.keep.undo** (P1): `Undo` on the board MUST cancel the action, and its card MUST be the current card on the return to Focus
    - **FR:undo.hold.keep.row** (P1): Page MUST show `Sending in a moment` on the row of each held action, and MUST turn off the actions of that row until it is sent or undone
    - **FR:undo.hold.keep.key** (P1): `Cmd+Z` (`Ctrl+Z` off macOS) on the board MUST undo the newest held action when no text field has the focus
    - **FR:undo.hold.keep.scope** (P1): `Undo` of an action with no card in the walkthrough MUST keep the card on screen and say that the action was cancelled
  - **FR:undo.hold.now** (P1): Page MUST send a held action at once when the owner closes the window or picks `Send now`
- **FR:undo.back** (P1): `Cmd+Z` or `Undo` MUST cancel the last held action and bring its card back as the current card
  - **FR:undo.back.restore** (P1): Undo MUST restore the draft and the answers that the card held
  - **FR:undo.back.many** (P2): Page MUST hold up to 5 actions at once and undo the latest first
- **FR:undo.sent** (P1): Page MUST undo an action that reached the host the way the board does
  > - @req FR:reactor/board-page/act.mark.undo
  - **FR:undo.sent.say** (P1): Page MUST say in the notice when an action cannot be undone
- **FR:undo.error** (P1): Page MUST bring the card back with the plain cause and `Try again` when the host fails a held action

### FR:path: Walk the path to ship

- **FR:path** (P0): Focus MUST show the path to ship for one milestone, one step at a time
  - **FR:path.step** (P0): A PR MUST be a step only when its main button changes the PR
  - **FR:path.step.asks** (P1): A PR in Needs decision with a real question MUST be a step, on Autopilot or not
  - **FR:path.step.never** (P0): `Review` and `Open the PR` MUST NOT be the main button of a step
  - **FR:path.step.waits** (P0): The owner's PR that waits on an open PR MUST NOT be a step to turn on Autopilot; a question or a review of it stays a step
  - **FR:path.ai** (P0): Work that the AI does MUST show on the track and not as a step
  - **FR:path.ready** (P0): A PR MUST join the path only when its AI review is ready
  - **FR:path.ready.vague** (P1): A vague question MUST go back to the AI and not show as a step
  - **FR:path.nomerge** (P0): The step for a PR that can merge MUST read `Turn on Autopilot`
  - **FR:path.progress** (P0): The progress line MUST read `n of m cleared`, with the need-you and AI counts under the track
  - **FR:path.due** (P1): The due chip MUST sit beside the title of the Focus header, and read `Due {Mmm d} – {n} days left`
  - **FR:path.due.tone** (P2): The due chip MUST be red when overdue, yellow within 3 days, and neutral after
  - **FR:path.due.none** (P2): The due chip MUST NOT show when the milestone has no due date
  - **FR:path.name** (P1): The Focus header and each milestone reference MUST read `{alias} {milestone}`, with the repo alias of Reactor
  - **FR:path.due.header** (P2): The list header MUST NOT show the due date while Focus is on
  - **FR:path.track** (P0): The ship track MUST draw one segment per PR, by who owns each part
  - **FR:path.track.click** (P1): A click on a segment MUST jump to that step
  - **FR:path.track.a11y** (P1): The ship track MUST be a labeled group, so each segment button is reachable
  - **FR:path.finish** (P0): The finish state MUST read `{Milestone} is ready to ship` with one next step
  - **FR:path.finish.ready** (P0): The finish state MUST read `ready to ship` only when every PR is cleared and none is skipped, snoozed, or held
  - **FR:path.finish.still** (P0): When the queue ends with PRs that still need the owner, the finish state MUST read `{n} still need you` with the cause
  - **FR:path.finish.still.go** (P0): `Go to them` MUST re-queue exactly the skipped and filtered PRs, and `Open the milestone` MUST NOT show
  - **FR:path.finish.one** (P1): The finish state MUST show one title, and the title MUST agree with the counts under the track
  - **FR:path.new** (P1): The new-PR chip MUST sit inline after the count, read `{n} new PR`, and add those PRs to the path on a click
  - **FR:path.finish.open** (P1): `Open the milestone` MUST open the GitHub milestones page in the pane
  - **FR:path.blocked** (P1): When only the AI holds PRs, Focus MUST read `Nothing needs you now` with `Back to the list`
  - **FR:path.options** (P1): A question MUST show a radio for one answer and a checkbox for many
  - **FR:path.options.confirm** (P1): One confirm button MUST send the answer of a question
  - **FR:path.flat** (P2): The question, context, and options MUST sit on the page surface, in no nested container
- **FR:review.facts** (P2): Details MUST show the facts the board knows, with no wait for the AI: author, size, checks, review state, and last activity, each as an icon and a value in one wrapping strip
  - **FR:review.facts.align** (P1): Every item of the strip, and every part of an item, MUST sit on one center line
- **FR:path.details** (P2): The size, checks, review state, and last activity MUST sit in a collapsed `Details` section

### FR:progress: See progress and how long it takes

Project Maintainer needs to see how far along they are and how long it takes, so that they can plan the time.

- **FR:progress.track** (P1): Every focus queue MUST draw one segment per card above the card, and one bar for more than 40 cards
  - **FR:progress.track.one** (P1): The card MUST show one track only, with Back and Skip at its ends; the ship track takes the place of the card segments
  - **FR:progress.track.a11y** (P1): The card track MUST be a progress bar that says how many cards are done
- **FR:progress.line** (P1): Page MUST show `n of N · ~m min left` in the header
  - **FR:progress.line.values** (P1): N MUST be the queue count, n the position, and m the effort of the cards not done
  - **FR:progress.line.live** (P2): Page MUST update the line as cards are added, done, skipped, or snoozed
- **FR:progress.bar** (P2): Page MUST show a progress bar with the same values as text for a screen reader
- **FR:progress.next** (P2): Page MUST list the next cards under `Up next (n)`, collapsed until the owner opens it
- **FR:progress.summary** (P1): Page MUST show a report of named PRs at the end of the queue
  - **FR:progress.summary.title** (P1): The heading MUST read `Done for now`, `Your queue is clear`, or `Nothing moved this time`, by what happened
  - **FR:progress.summary.line** (P1): The status line MUST show the counts above zero and the active time in Focus
  - **FR:progress.summary.time** (P1): The active time MUST count only while the view shows and the owner acted in the last 2 minutes
  - **FR:progress.summary.moved** (P1): Section `Moved forward` MUST list each PR with the action Reactor sent
  - **FR:progress.summary.later** (P1): Section `For later` MUST list the snoozed PRs with their return time, then the skipped PRs
  - **FR:progress.summary.waiting** (P1): Section `Still waiting on you` MUST list up to 3 PRs that wait, with the reason
  - **FR:progress.summary.empty** (P2): A section with no PRs MUST NOT show
  - **FR:progress.summary.primary** (P1): The main button MUST open the next PR when one waits, else `Go again` when skips exist, else `Back to the list`
  - **FR:progress.summary.again** (P2): The summary MUST offer `Go again`, which rebuilds the queue with the skipped cards first
  - **FR:progress.summary.back** (P2): The summary MUST offer `Back to the list`
  - **FR:progress.summary.more** (P2): A section MUST show 5 rows, and a `Show n more` button for the rest
  - **FR:progress.summary.answer** (P2): A moved row MUST show the answer given to a decision
  - **FR:progress.summary.failed** (P1): A row MUST show `Did not send` with `Try again` when its action fails
  - **FR:progress.summary.failed.many** (P2): Page MUST show `n actions did not send` with `Try all again` when 2 or more fail
  - **FR:progress.summary.persist** (P2): Page MUST keep the outcome of each card with the saved walkthrough
  - **FR:progress.summary.plain** (P2): The summary MUST NOT show a time saved or an emoji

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
- **NFR:agent.push** (P1): Host MUST push each command to the page over an event stream
  - **NFR:agent.push.off** (P1): Page MUST send no request for commands while Focus is off
- **FR:agent.private** (P1): Host MUST keep the Focus state in memory and serve it to the page origin only
- **FR:agent.ui** (P1): Each Focus control MUST have a stable role, an accessible name, and a `data-testid`

### FR:keys: Work by keyboard

Project Maintainer needs every Focus action on the keyboard, so that a walkthrough never needs the pointer.

- ~~**FR:keys.@keys**~~: [deprecated: FR:keys.mod] Interface: single keys, active while no text field has the focus and no modifier is held
- **FR:keys.mod** (P0): Focus MUST act only on a key held with `Cmd` (`Ctrl` off macOS), or `Esc`: a single key MUST never act, move, skip, snooze, choose, or open anything, a focused control keeps its native keys, and no shortcut acts while a text field has the focus
- **FR:keys.accept.mod** (P0): `Cmd+Enter` MUST run the recommended action of the card; on a question or decision card it MUST send the chosen answers, with the recommended option for each question that has none chosen
- **FR:keys.move.mod** (P1): `Cmd+Right` MUST show the next card, and `Cmd+Left` MUST do what `Back` does (`FR:back`)
- **FR:keys.undo** (P1): `Cmd+Z` MUST run Undo, and Skip and Snooze MUST have no key
- **FR:keys.sheet** (P2): `Cmd+/` MUST open the cheat sheet of Focus with the whole map
- ~~**FR:keys.accept**~~: [deprecated: FR:keys.accept.mod] `Enter` MUST run the recommended action of the card
- ~~**FR:keys.digits**~~: [deprecated: FR:keys.mod] The digits `1` to `4` MUST run the primary action and then the alternatives in the order on screen
  - ~~**FR:keys.digits.decision**~~: [deprecated: FR:keys.mod] On a decision, the digits MUST choose the option of that number
    > - @req FR:reactor/decisions/use.keys.safe
- ~~**FR:keys.move**~~: [deprecated: FR:keys.move.mod] `j` or `Right` MUST show the next card and `k` or `Left` the one before
  - **FR:keys.move.safe** (P1): Moving between cards MUST NOT send an action
- ~~**FR:keys.skip**~~: [deprecated: FR:keys.undo] `s` MUST run Skip, `l` Snooze, and `u` Undo
- ~~**FR:keys.why**~~: [deprecated: FR:keys.sheet] `?` MUST open the cheat sheet of Focus with the whole map
  - ~~**FR:keys.why.pop**~~: [deprecated: FR:keys.mod] `w` MUST open the popover of `FR:order.why.detail`
- **FR:keys.exit** (P1): `Esc` MUST close an open menu or popover first, then leave Focus
- ~~**FR:keys.show**~~: [deprecated: FR:view.keys.hint] Each button MUST show its key on hover and keyboard focus only

### FR:a11y: Use Focus with a screen reader and no motion

Project Maintainer needs Focus to work without sight or a pointer, so that it never blocks them.

- **FR:a11y.region** (P1): Page MUST announce each new card in a polite live region with its title, `FR:order.why` line, and position
- ~~**FR:a11y.focus**~~: [deprecated: FR:a11y.focus.title] Page MUST move the keyboard focus to the primary button of the new card
  - **FR:a11y.focus.return** (P1): Page MUST return the keyboard focus to the row of the last card when Focus ends
- **FR:a11y.focus.title** (P1): Page MUST move the keyboard focus to the title of the new card, never to a button, so that a stray `Enter` or `Space` does nothing
- **FR:a11y.labels** (P1): Each button MUST carry a name and its key in `aria-keyshortcuts`
- **FR:a11y.announce** (P1): Page MUST announce a held action, an undo, an error, and `+n new` in a live region
- **FR:a11y.contrast** (P2): Page MUST keep every text at a contrast of 4.5 to 1 in both looks
  - **FR:a11y.contrast.color** (P2): Page MUST NOT carry a meaning in color alone
- **FR:a11y.ring** (P2): The heading of the summary MUST show a calm focus ring when it takes the focus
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
  - **FR:states.action.retry** (P1): The alert line of a failed action MUST offer `Try again` for that action
  - **FR:states.action.dismiss** (P2): The alert line MUST offer a button that dismisses it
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

`Cmd` is `Ctrl` off macOS. No single key acts (`FR:keys.mod`).

| Key | Action |
| --- | ------ |
| Cmd+Enter | Run the recommended action |
| Cmd+Right | Next card |
| Cmd+Left | Card before |
| Cmd+Z | Undo |
| Cmd+/ | Cheat sheet |
| Esc | Close a menu, then leave Focus |

## Later (not built)

These requirements have no code yet. Priorities stay as written. This list records state and decides nothing.

- Queue: `FR:queue.scope.change`, `FR:queue.scope.clear`, `FR:queue.cross`, `FR:queue.notify`, `FR:queue.notify.after`
- Order and view: `FR:order.why.detail`, `FR:order.steer.drag`, `FR:view.margin`
- Card: `FR:card.alternatives.comment`, `FR:card.alternatives.draft`, `FR:card.decision.edit`, `FR:card.followup`
- Undo and progress: `FR:undo.back.restore`, `FR:undo.sent`, `FR:undo.sent.say`, `FR:progress.bar`, `FR:progress.next`
- States: `FR:states.empty.count`, `FR:states.empty.scope`, `FR:states.empty.clear`, `FR:states.loading`, `FR:states.failed`, `FR:states.stale`, `FR:states.pane`, `FR:states.offline`, `FR:states.offline.send`

## Architecture Constraints

- Focus reads the queue and runs the actions of the board; it adds no host call, no second scorer in the host, and no second action path
- Page scores the queue from fields the rows already carry

## External Dependencies

- None
