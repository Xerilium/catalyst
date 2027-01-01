---
id: reactor/board-page
title: Reactor Board Page
description: Host-agnostic page that shows every PR in attention groups, with filters, row details, and one action per row.
dependencies:
  - reactor/actions
  - reactor/chat
  - reactor/queue
  - reactor/queue-feed
  - reactor/sweep-driver
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor Board Page

## Purpose

Replace the owner's PR board with one page that shows what to do next, in the same order and the same way in every host.

## Scenarios

### FR:open: Open the board and see what to do now

Project Maintainer needs to open the page and see their PRs by group so that they know what to do first.

- **FR:open.@page** (P1): Interface: `<QueuePage host={host} />`
- **FR:open.input** (P1): Host (@req FR:$queue-host) — supplies the queue, actions, comments, saved page state, change events, and link-out
- **FR:open.brand** (P1): Page MUST show the heading `Reactor`, with no count, at the left of the top bar
  - **FR:open.brand.window** (P2): Page MUST set the window title to `Reactor (n need you)`, where n counts the rows in the Needs me groups
    - Page MUST set the title to `Reactor` when n is zero
- **FR:open.groups** (P1): Page MUST show one section per non-empty group, in group order, with its title and count only
  > - @req FR:reactor/queue/groups.first
  - **FR:open.groups.titles** (P2): Page MUST title each group and sub-group by the name in `FR:reactor/queue/groups.tree`, in that order, with the sub-groups under their parent
  - **FR:open.groups.layered** (P1): Page MUST show a parent group as a header with the sum of its sub-groups' counts, and its non-empty sub-groups under it, in the order of `FR:reactor/queue/groups.tree`; a group with no sub-groups stays one header level
    > - @req FR:reactor/queue/groups.tree
    - **FR:open.groups.layered.style** (P3): Page MUST draw a sub-group header at 13px, weight 600, in the muted text color, 16px right of the parent header, with its own chevron and muted count, and its rows one more step right; the parent keeps its emoji and the sub-groups carry none
    - **FR:open.groups.layered.aria** (P3): Page MUST set `aria-expanded` on both header levels, and `aria-controls` to the section each controls
    - **FR:open.groups.layered.state** (P1): Page MUST save the open state of a parent and of each sub-group on its own, and a closed parent MUST keep the state of its sub-groups
      - A parent opens by default when one of its sub-groups does
    - **FR:open.groups.layered.count** (P2): Page MUST show the rolled-up count on a closed parent
    - **FR:open.groups.layered.filtered** (P2): Page MUST drop a parent with no row after the filters, and MUST count only the rows left in a sub-group and its parent
  - **FR:open.groups.sub.rule** (P1): Page MUST show the rows of any group all in sub-groups or all flat, MUST show sub-group headers only when two or more sub-groups are not empty, and MUST fail the build when a row sits loose beside sub-groups
  - **FR:open.groups.decision.subs** (P1): Page MUST split Needs decision by kind into Questions, Approvals, Suggested tasks, and AI needs help, each with a row home, and hide an empty kind
  - **FR:open.groups.flat** (P1): Page MUST show each sub-group as its own group, titled `Parent: Child` with the parent's emoji, when the owner sets the layout to Grouped, and MUST reuse the saved open state of each sub-group
    - A group with no sub-groups keeps its title
  - ~~**FR:open.groups.layout**~~: [deprecated: FR:open.list] Page MUST offer the layout in Settings (`FR:settings.layout`), keep it across visits, and default it to Layered
  - **FR:open.list** (P1): Page MUST offer a `List` choice of `Nested`, `Grouped`, and `Priority` in the command bar of the PR list, with `Nested` as the default
    - **FR:open.list.keep** (P1): Page MUST save the `List` choice with the page state
    - **FR:open.list.guide** (P2): The `List` menu MUST hold a `What are the groups?` item that opens the groups guide (`FR:guide`)
    - **FR:open.list.ranked** (P1): `Priority` MUST show every PR of the view in one list with no groups, in score order (@req FR:reactor/queue/list.rank)
    - **FR:open.list.ranked.why** (P1): Each row of the ranked list MUST say in a few words why it ranks there
    - **FR:open.list.ranked.counts** (P1): Every count and search match MUST agree with the ranked list
    - **FR:open.list.ranked.pinned** (P2): With `Pinned` selected, `Priority` MUST show the pinned PRs in one list in score order
  - **FR:open.groups.title.style** (P3): Page MUST show the count in muted small text beside the group title
  - **FR:open.groups.info** (P2): Every group header, parent and sub-group, MUST have an info icon after its title whose balloon shows on hover and on keyboard focus, with the one-line description of that group (`FR:guide.source`) and a `Learn more` link that opens the groups guide (`FR:guide`) at that group
  - **FR:open.groups.pad** (P3): Page MUST put 16px of space above the first group
  - **FR:open.groups.none** (P3): Page MUST NOT show a group description
  - **FR:open.groups.filtered** (P1): Page MUST hide a group that has no row after the filters, with its header and its count
    - **FR:open.groups.filtered.kinds** (P1): Page MUST apply the rule to the Needs me toggle, repo, milestone, and search filters
    - **FR:open.groups.filtered.keep** (P1): Page MUST keep the saved open or closed state and the order of a hidden group
    - **FR:open.groups.filtered.back** (P2): Page MUST show the group again when a row matches again
  - **FR:open.groups.snoozed** (P2): Page MUST show a snoozed PR in the Snoozed group under On hold, titled `Snoozed until {Mmm d}`, and move a row there as soon as the owner snoozes it
    - **FR:open.groups.snoozed.hold** (P2): A snoozed PR MUST leave every other group and count at once, appear only under On hold > Snoozed, and return to its own group when the snooze ends
    > - @req FR:reactor/queue/groups.snoozed
- **FR:open.rows** (P1): Page MUST show one row per PR in the order of its group
  > - @req FR:reactor/queue/list.order
  - **FR:open.rows.fields** (P1): Row MUST show these, in order:
    - Details chevron, in the first column, under the group chevron
    - Owner agent link
    - Repo emoji
    - PR number link
    - Type emoji (feature 💎, fix 🛠️, song 🎵, album 💿, AI 📋)
    - Feature and subject
    - Group extras
    - Action select
  - **FR:open.rows.link** (P1): Page MUST make the PR number a link to the PR
  - **FR:open.rows.agent** (P3): Page MUST make the owner agent a link to its session, empty when none
    - **FR:open.rows.agent.tip** (P3): Link MUST show `Owner session: {title}` on hover
      > - @req FR:reactor/queue/rows.agent.title
    - **FR:open.rows.agent.open** (P2): Page MUST open the session link through the host, outside the pane
  - **FR:open.rows.emoji** (P3): Page MUST show the repo icon the row carries exactly as the owner chose it, emoji or Fluent icon, else a fixed Fluent icon from the repo name
    - **FR:open.rows.emoji.tip** (P3): Emoji MUST show the repo name without the owner on hover
  - **FR:open.rows.type** (P2): Page MUST show the type of the row as a flat monochrome Fluent icon, 16px, in the secondary text color, never an emoji; the icon table is owned by the page
    - feature Sparkle, fix Bug, song MusicNote, album Library, AI Clipboard, FR Lightbulb, docs Document, chore Toolbox, CI Flow, refactor Layer, spec Notebook, perf Flash, test Beaker, build Box, style PaintBrush, revert Link, other Circle
    - **FR:open.rows.type.tip** (P3): Icon MUST show the type name on hover
  - **FR:open.rows.layout** (P2): Row MUST fill the width of the board as a grid of fixed regions: the details chevron, the repo icon, the PR number, the type icon, the feature, the subject (all the width the other regions leave), the other chips (right-aligned, only as wide as their content), the milestone, the lines, and the actions
  - **FR:open.rows.pinned** (P2): Row MUST pin its right region as three aligned columns: milestone label, lines, and actions
  - **FR:open.rows.lines.format** (P2): Row MUST show the line count as is under 1000, as `#.#K` from 1,000 to 9,999, as whole `K` from 10,000 to 999,499, then the same pattern in `M`; a `.0` MUST drop and rounding MUST carry to the next unit (999,500 shows `1M`, 9,950 shows `10K`)
  - **FR:open.rows.draft** (P2): Page MUST start the subject of a draft PR with `Draft: `
    > - @req FR:reactor/queue/rows.draft
    - **FR:open.rows.draft.dim** (P3): Page MUST dim a draft row, and restore full strength on hover
  - **FR:open.rows.widths** (P3): Row MUST give the feature column 9 characters and the subject the rest of the width
    - **FR:open.rows.widths.grow** (P2): Subject MUST grow into every pixel the fixed regions leave, cut with an ellipsis, and the other chips MUST take no more width than their content
  - **FR:open.rows.cap** (P2): Row MUST cut the feature and subject to fit and show the full text on hover
  - **FR:open.rows.extras** (P2): Row MUST show the extras of its group, in this order:
    - The dev-server state in Needs live test: `No server`, `Starting` with a spinner, or the server address as a link while it runs
    - Lines changed, or `.xe/` lines in the Needs Autopilot leaves
    - `.xe ?` when the `.xe/` lines are unknown
    - Time since update in the Needs Autopilot leaves
    - The ETA in Not reviewed and Recommend: Request changes
    - The ask tag in Needs decision
    - The pending action tag
    - The comment tag
    - The milestone
  - **FR:open.rows.extras.age** (P3): Row MUST round the time since update to the nearest minute, hour, or day
  - **FR:open.rows.extras.eta** (P3): Row MUST show the ETA as `Mmm d hh:mm`, and drop it once a verdict exists
  - **FR:open.rows.extras.ask** (P2): Row MUST show the ask tag in Needs decision only, as the report tag of one to three words
    > - @req FR:reactor/queue/rows.tag
    - Row MUST show the ask in full on hover
  - **FR:open.rows.extras.action** (P3): Row MUST show the pending action tag as its emoji and age
    - Tag MUST show the one-line description of the action on hover
  - **FR:open.rows.extras.comment** (P3): Row MUST show the comment tag as `💬` and its age, with the comment text on hover
  - **FR:open.rows.extras.server** (P2): Row MUST open the server link through the host, outside the pane
    - **FR:open.rows.extras.server.state** (P2): The server state of a row in Needs live test MUST read the host's `serverState` (`starting` or `running`; a row with a server address and no state is running; a row with neither has no server)
  - **FR:open.groups.live.split** (P2): Needs live test MUST hold two groups, `Active server` (a PR whose dev server starts or runs, as the host's group `live-active` says) and `Waiting for a server` (every other PR), each titled with its count, and both MUST open by default
    - **FR:open.groups.live.active** (P2): A row in Active server MUST be larger than a normal row: under the PR title it MUST show the server address as a link, or `Starting` while the server starts, and the test instructions from the PR's test plan, or `No test plan in this PR` when the PR has none
      - **FR:open.groups.live.open** (P1): A row with a running server MUST show the address nowhere, and MUST offer one prominent Open server button (a link in the Waiting for a server group) that opens the server in the pane, as the Server tab of its PR; the test steps MUST show once, in the details The active server row MUST also offer Open in browser (secondary, external-link icon), then the test count.
      - **FR:details.wrap** (P1): Every value in the details, links included, MUST wrap inside its container and break a long word
      - **FR:details.markdown** (P1): Test steps, blockers, and every detail text MUST show as formatted markdown (lists with sub-bullets, code spans, bold, italics, links), never as raw markers.
      - **FR:details.markdown.safe** (P1): Markdown MUST build elements, never HTML; raw HTML shows as text, and only http and https links are links, which open by FR:link.external.
      - **FR:open.rows.title.width** (P1): A row title MUST take all the width its row leaves and be cut with an ellipsis only at that edge; the extras share its cell, so they cost it only their own width.
      - **FR:open.groups.live.elapsed** (P2): A starting server MUST show its elapsed time, ticking each second, only in the nested row; the main line keeps the word Starting.
      - **FR:layout.shell** (P1): The window shell classes (the pane area and its split) MUST each have one rule, and a row class MUST NOT share a name with one; the window and the page MUST NOT scroll.
      - **FR:nav.loading** (P1): The nav and the top bar MUST show while the first queue loads and when it fails; only a loaded, empty queue hides the nav.
      - **FR:pane.stale.loading** (P1): The pane MUST NOT say a PR is no longer in the list until the first queue is read.
  - **FR:open.rows.stalled** (P2): Row MUST show a flat, borderless `ClockAlarm` icon chip after the PR number cluster when the row is stalled, in the muted text color with no fill, as `role=img` with the label `Stalled: {reason}`, and the same text as its tooltip, and MUST NOT take a column
  - **FR:open.rows.parked** (P2): Row MUST show a flat, borderless `ArrowSyncDismiss` icon chip, like the stalled chip (`FR:open.rows.stalled`), while Auto-sweep has parked the PR (`FR:reactor/sweep-driver/park`), as `role=img` with the label and tooltip `Auto-sweep stopped on this PR after repeated errors. Retrying later.` then the error the host gives, and MUST NOT take a column or add a filter
    > - @req FR:reactor/queue/rows.stalled
  - **FR:open.rows.extras.draft** (P3): Row MUST show a `Draft` chip on a draft PR in Waiting on others
  - **FR:open.rows.extras.milestone** (P3): Row MUST show the milestone at no more than 9 characters, with `{repo name} · {milestone}` on hover
- **FR:open.shown** (P2): Page MUST show `n of N open PRs shown.` in the subtitle, with the filters applied to n
  - **FR:open.shown.total** (P3): N MUST count every in-scope PR and suggested task
  - **FR:open.shown.count** (P3): n MUST count the rows the list shows, suggested tasks included, under the filters, the view, and the search, and MUST NOT count a pinned or snoozed row
- **FR:open.empty** (P2): Page MUST say nothing waits on the owner when the queue has no rows
  - **FR:open.empty.first** (P2): When no account and no repo is set, Page MUST show the first-run title alone with one `Add repos` button that opens Settings
- **FR:open.none** (P3): Page MUST say `No PRs match.` when the filters hide every row and no search match exists outside the view (@req FR:filter.search.outside)
  - **FR:open.none.suggest** (P1): When two or more of repo, milestone, and `Needs me` together leave no row, Page MUST offer at most five filter sets that do show PRs, each with its count, the filter added last first, and MUST change no filter until the owner picks one
  - **FR:open.none.chips** (P3): Page MUST show one removable chip for each active filter beside that line
  - **FR:open.none.clear** (P3): Page MUST offer a `Clear filters` button that drops every filter
  - **FR:open.none.stay** (P3): Page MUST keep the filter bar, and keep the focus on the control the owner used
- **FR:look.consistent** (P1): Page MUST show every PR of a list as the one PR row and every list heading as the one group header; a temporary note is one banner line above the row, never a layout of its own
- **FR:open.footer** (P2): Page MUST end with a footer that holds the could-not-read line when it is set
  - **FR:open.footer.unread** (P2): The could-not-read line MUST show the count in `unread` when it is set
    > - @req FR:reactor/queue/hidden.unread
  - **FR:open.footer.quiet** (P3): Page MUST show the summary lines in muted small text

### FR:details: Read a row's detail

Project Maintainer needs the short text behind a row so that a one-line row stays one line.

- **FR:details.toggle** (P1): Page MUST toggle a row's details on a click anywhere on the row
  - **FR:details.toggle.controls** (P1): Page MUST leave a click on a link, the action select, or the chevron button to that control
  - **FR:details.toggle.none** (P2): Page MUST show no chevron for a row with no details
    - **FR:details.toggle.none.open** (P1): Page MUST open the PR on a click on a row with no details
  - **FR:details.toggle.inside** (P2): Page MUST NOT toggle on a click inside open details, or on a click that ends a text selection
- **FR:details.content** (P1): Details MUST show the fields the group carries, in this order:
  - The failure of a saved action that did not run
  - The pending action and its age
  - Context, problem, and proposal
  - The blocker, or the reason
  - Numbered live test steps
  - Stale status: why the label of the PR is out of date
  - Author: the author of a PR the owner did not write
  - State: the draft state
  - Status: the report items, and the age of the WIP label in the Needs Autopilot leaves
  - Milestone, size, and update age
  - **FR:details.grid** (P2): Page MUST lay the fields out in a grid of one label column and one value column
    - Label: 11px, small caps, muted
    - Value: at most 64 characters wide
    - **FR:details.grid.rule** (P3): Page MUST draw a hairline between fields
    - **FR:details.grid.narrow** (P3): Page MUST stack label above value when the board column is under 720px wide
  - **FR:details.label** (P2): Page MUST label the blocker field `Blocker` in Recommend: Request changes, `Reason` in Does not fit a group, `Waiting on` in Approved, and `Why` elsewhere
  - **FR:details.action** (P3): Page MUST word the action field as the one-line description of the action, then `· set {age} ago`
  - **FR:details.author** (P2): Page MUST show the author of a PR the owner did not write as its own field `Author`, with the login alone
  - **FR:details.state** (P2): Page MUST show the state of a draft PR as its own field `State`, worded `Draft`
  - **FR:details.where** (P2): Page MUST label `Status` only the lines that say where the PR stands: the report items, and the age of the WIP label in the Needs Autopilot leaves
  - **FR:details.blockers** (P1): Details MUST show a `Blockers` field that lists each blocker of `FR:reactor/queue/rows.blockers`, with each failing check as a nested link that shows its name and state
    - **FR:details.stale** (P1): Details MUST show one plain line for a row the host marks stale: the reason, then `Status is out of date. Reactor is updating it.`, such as `Label says Needs: Review, but 3 threads are unresolved. Status is out of date. Reactor is updating it.`, and MUST NOT offer an action for it
    - **FR:details.parked** (P2): Details MUST show a parked PR as one `Auto-sweep` line: `Trying again {when}, after repeated errors.`, then the error the host gives
      - **FR:details.parked.question** (P1): Page MUST NOT show that line while a question of the PR is open: the question says what the run needs
    - **FR:details.blockers.stale** (P1): Details MUST say `Needs attention label may be outdated: no failing checks or open threads.` for a PR that `FR:reactor/queue/rows.blockers.label` marks
  - **FR:details.size** (P2): Details MUST show the size as labeled numbers, never one bare `Size` field: `Lines` as `+{added} −{deleted}`, `Files changed` as a count, and `.xe lines` in the Needs Autopilot leaves with a tooltip that says what it counts
  - **FR:details.attrs** (P2): Page MUST show each attribute the queue carries as its own field, in sentence case, in the grid of `FR:details.grid`, and MUST NOT show a field with no value
  - **FR:details.full** (P1): Page MUST show the full text of a Needs decision row in its details, wrapped, with line breaks, `A)` and `B)` options and bullets as lists, and backticks as code; it MUST NOT cut the text
  - **FR:details.format** (P2): Page MUST put each of these on its own line in a field text:
    - Each option of `(a) (b) (c)`
    - Each of `A:`, `B:`, and `C:`
    - The text after `Options:`
  - **FR:details.recommend** (P2): Page MUST show a sentence that starts with `Recommend` on its own line, in bold and the recommend color
  - **FR:details.code** (P3): Page MUST show text in backticks as inline code
  - **FR:details.indent** (P3): Page MUST nest the details under the row: indented 28px from the row, on a 1px guide line, one field per line
  - **FR:details.groups** (P2): Page MUST group the fields it shows under these labels, in this order, and omit a group with nothing to show: Overview (state, author, milestone, size), Ask (context, problem, proposal, why, steps), Status (report items), Timing (updated, WIP age)

### FR:filter: Narrow the board

Project Maintainer needs to narrow the board to one repo, one milestone, or one search so that they work through one slice at a time.

- **FR:filter.needs** (P1): Page MUST show one `Needs me` lens as the first item of the navigation, with the Needs me count in the accent color, and MUST show no Needs me or All control in the top bar; Needs me is a lens across every collection, not a collection
  - **FR:filter.needs.groups** (P1): Page MUST show only the Needs me groups while it is on
    - Groups: Recommend: Approve, Recommend: Request changes, Needs decision, Needs live test, and the four Needs Autopilot sub-groups
  - **FR:filter.needs.tip** (P3): Lens MUST show `Groups where the next move is yours: approve, review, decide, live test, or turn on Autopilot` on hover
  - **FR:filter.needs.state** (P2): Lens MUST set `aria-pressed`, and a second click MUST clear it
  - **FR:filter.needs.keep** (P2): Page MUST save the toggle with the page state
- **FR:filter.pinned** (P1): Page MUST show a `Pinned` switch (pin icon, count) in the navigation just under Needs me that shows or hides the Pinned group, on by default, with no chevron and no change to the page title
  - **FR:filter.pinned.add** (P1): While the switch is on, a pinned PR MUST show on top of every repo, milestone, and Needs me filter; while it is off, the board MUST show no pinned PR
  - **FR:filter.pinned.count** (P1): The Pinned count MUST be the number of pinned PRs, the same under every filter, search, and switch state, and the switch MUST NOT change any other count
  - **FR:filter.pinned.keep** (P2): Page MUST save the switch with the page state
- **FR:filter.repo** (P1): Page MUST show one row per repo in the collection flyout of the scope rail
  - **FR:filter.repo.group** (P2): Page MUST group the chips in the containers the policy names
  - **FR:filter.repo.sort** (P2): Page MUST sort each container by count, highest first
  - **FR:filter.repo.tip** (P3): Chip MUST show the display name of the repo on hover, else the repo name without the owner
    > - @req FR:reactor/queue/policy.names
  - **FR:filter.repo.ties** (P3): Page MUST break equal counts by the first repos of the policy, a repo that no first repo names first, then by name
    > - @req FR:reactor/queue/policy.first-repos
  - **FR:filter.repo.order** (P2): Page MUST order the containers as the queue lists the collections
  - **FR:filter.repo.emoji** (P2): Every place that shows a repo MUST show one icon for it: the Settings value of the repo, else of its owner, else the emoji its rows carry, else a fixed emoji from the repo name
- **FR:filter.milestone** (P1): Page MUST show a Milestones group in the scope rail with a `Latest` tile, a tile for each pinned milestone, and a `More` tile that opens a popover with:
  - A `Latest` item
  - An item for each milestone
  - **FR:filter.milestone.search** (P2): The popover MUST filter its milestone items by a search box, matching the milestone or the repo name
  - **FR:filter.milestone.pin** (P1): Page MUST pin a milestone into the rail when the owner selects it in the popover, keep the pins in the saved page state, and list each pin under `Latest` as a tile with its count
    - A pinned tile toggles the milestone filter like a popover item
    - Deselecting a milestone in the popover MUST NOT unpin it
    - **FR:filter.milestone.pin.order** (P2): Page MUST list the pins in the order of the milestone menu (`FR:filter.milestone.menu.sort`), not the order they were pinned.
    - **FR:filter.milestone.pin.closed** (P2): Page MUST drop a pin when the read data shows its milestone closed
    - **FR:filter.milestone.pin.icon** (P2): A pinned tile MUST show the icon of the milestone's repo (the first repo when several share the name) in place of the milestone flag when expanded, and its tooltip MUST add the repo name; `Latest` and `More` keep their own glyphs
  - **FR:filter.milestone.more.glyph** (P3): The `More` tile MUST show the generic milestone flag on the left and its chevron at the right end of the row when the navigation is wide, and as a small corner mark in the rail, with the tooltip `More milestones`
    - **FR:filter.milestone.pin.remove** (P2): A pinned tile MUST offer a remove button on hover and focus, in the count slot when expanded and on the icon's corner when collapsed, with the tooltip `Remove from navigation`, and `Delete` on the focused tile MUST remove it too
    - Removing a pin MUST also clear its selection
    - Collapsed pinned tile MUST show a short form of the milestone name as its icon
  - **FR:filter.milestone.multi** (P1): Page MUST combine selected milestones with OR
  - **FR:filter.milestone.picked** (P2): The nav MUST list every selected milestone, pinned or not
  - **FR:filter.milestone.sort** (P2): Page MUST sort milestones in the one order of `FR:filter.milestone.menu.sort` in the rail, the menu, and the pins
  - **FR:filter.milestone.latest** (P2): The `Latest` chip MUST select the rows marked `latest`
    > - @req FR:reactor/queue/rows.milestone.latest
  - **FR:filter.milestone.menu** (P2): The menu MUST close on an outside click or `Escape`
    - **FR:filter.milestone.menu.sort** (P2): Page MUST sort milestones with one shared comparator: the repo alias A to Z, then the version oldest first, so the next release leads (v0.4.3, v0.4.4, v0.5, v0.5.1, v0.6), then the names that are no version in natural order (P2 before P10), with `None` last; every list of milestones, including the Start Focus dialog, uses it
    - **FR:filter.milestone.menu.item** (P2): Each menu item MUST show the repo emoji, the repo name, the milestone, and its count
  - **FR:filter.milestone.name** (P2): Page MUST treat milestones of one name in many repos as one chip
    - The chip label MUST start with the emoji of each of those repos
    - The chip MUST show its count and, on hover, the repos and the earliest due date
  - **FR:filter.milestone.latest.count** (P2): The `Latest` count MUST follow the filters in force: the selected collection and repos, the search, and Needs me
  - **FR:filter.milestone.latest.tip** (P3): The `Latest` chip MUST show the latest milestone of each repo on hover
    - The tip MUST end with `Repos with no milestone show their PRs with no milestone.`
  - **FR:filter.milestone.menu.zero** (P3): The menu MUST dim an item with a zero count
  - **FR:filter.milestone.menu.stay** (P3): The menu MUST stay open when the owner picks an item
- **FR:filter.scope** (P1): Page MUST show a scope rail at the left of the window, under the top bar, in place of the sidebar and the chip bars
  - Where this scenario says chip, it means a rail tile, a flyout row, or an active-filter token.
  - **FR:filter.scope.tiles** (P1): Rail MUST list the Needs me lens, one tile per collection, the Milestones tiles of `FR:filter.milestone`, each with its count, and Settings at its foot, and MUST NOT list All PRs
    - **FR:filter.scope.tile** (P1): Collapsed tile MUST show a 24px icon with its count as a 16px pill on the icon's top-right corner, only when the count is above 0 and the real number, shortened (`12k`) only above 9,999, in a neutral tint, and in the accent while the collection has rows that need the owner
    - **FR:filter.scope.tile.badge** (P2): The count badge of a collapsed tile MUST be a brand fill for the selected tile and a dark fill for every other tile, for collections and milestones alike, with text that keeps AA contrast.
    - **FR:filter.scope.tip** (P2): Every rail item, collapsed or expanded, MUST show a Fluent tooltip to the right of the item with its name and count, and its name in `aria-label`
    - **FR:filter.scope.milestones.label** (P2): Milestones group MUST sit under a hairline, with the label `Milestones` when the rail is expanded; the `More` tile MUST show a flag icon, and the flyout MUST title itself with the same flag
  - **FR:filter.scope.state** (P1): Navigation MUST have three states, expanded (a 232px list of icon, name, and count, the default), collapsed (a 52px icon rail), and hidden (0px), and keep the state
    - **FR:filter.scope.state.toggle** (P1): The top bar toggle and `Cmd+B` or `Ctrl+B` MUST cycle expanded, collapsed, hidden, and expanded again; `Alt+Cmd+B` or `Alt+Ctrl+B` and an Alt-click on the toggle MUST switch between collapsed and expanded
    - **FR:filter.scope.state.menu** (P2): View menu MUST offer `Toggle Navigation` with `Cmd+B` or `Ctrl+B`, and `Expand or Collapse Navigation` with `Alt+Cmd+B` or `Alt+Ctrl+B`
  - **FR:filter.scope.project** (P1): A collection tile MUST toggle all its repos in or out of the selection on a click, and open a 280px flyout of its repos from its chevron, the Right key, or the `Choose repos` entry of its context menu
    - **FR:filter.scope.flyout** (P1): Flyout MUST list each repo with a checkbox, its icon, its name, and its count, plus Select all and Select none
    - **FR:filter.scope.select** (P1): One rule MUST serve every nav item (collection, repo, milestone): a click, `Enter`, or `Space` toggles the item in or out of the selection of its group, nothing selected means everything, and every selected item shows as selected; a plain click MUST NOT replace the selection
    - **FR:filter.scope.only** (P1): `Alt`-click or a double-click on a collection, repo, or milestone MUST select only that item, as does `Show only this` in its context menu (right-click or the Menu key); Page MUST NOT add tooltip text for these gestures
    - **FR:filter.scope.lens** (P1): Needs me and Pinned MUST toggle on and off with no change to the collection, repo, or milestone selection, and MUST intersect with it; their counts follow the selection, and Needs me with several collections selected shows the sum
    - **FR:filter.scope.repos.chevron** (P1): A collection tile MUST have its own chevron button (`Choose repos`) at its right tip that opens the repo flyout, shown on hover and keyboard focus only (never for a tile that only holds the focus of a click), while the count stays visible and moves left to make room when the rail is wide, in line with the right edge of the count when the rail is wide and as a small corner mark when it is narrow; a click on the tile body MUST still filter to the whole collection, and the right-click and `Right` arrow MUST still open the flyout
  - **FR:filter.scope.keys** (P2): Rail MUST be one tab stop with roving arrow keys, toggle on `Space`, open the flyout on `Right`, and close it on `Esc` with the focus back on the tile
  - **FR:filter.scope.zero** (P3): Rail MUST dim a tile or row with a zero count and keep it listed
  - **FR:filter.scope.narrow** (P2): Window under 900px wide or with the rail hidden MUST offer one Filters button in the top bar that opens the same items in a popover
  - **FR:filter.scope.active** (P1): Page MUST name the scope in force in the top bar title with a clear button while a filter is on, and MUST show no chip row
  - **FR:filter.scope.space** (P1): Page MUST NOT list repos in the rail itself, and MUST NOT take board width for chip rows
- **FR:filter.search** (P1): Page MUST filter by number, title, repo name, feature, and subject as the owner types, and MUST NOT match the type prefix of a title or the owner of a repo
  - **FR:filter.search.ring** (P1): Search box MUST draw its focus ring around the whole box, border included, and no ring on its inner field
  - **FR:filter.search.keys** (P2): `Cmd+F` or `Ctrl+F` MUST focus the search box, and `Esc` MUST clear it, then leave it
  - **FR:filter.search.outside** (P1): A search MUST also list each matching PR that the view does not show, as ordinary PR rows in an `Other matches` group below the matches in view
    - Filters and lenses: collection, repo, milestone, `Needs me`, and `Pinned`; also snoozed, queued, and collapsed rows
    - **FR:filter.search.outside.order** (P2): The section MUST list first the PRs that match more of the filters in force
    - **FR:filter.search.outside.none** (P1): When no row is in view and the section has a match, Page MUST say `Nothing in this view.`, never `No PRs match.`
    - **FR:filter.search.outside.open** (P1): A click on a match MUST open the PR and leave the filters, the view, and the collapsed groups as they are
    - **FR:filter.search.outside.hidden** (P2): A search for the number of a PR that the queue read and keeps off the list MUST offer to open it on GitHub, for each repo in view, with no new read
- **FR:filter.combine** (P1): Page MUST combine repo, milestone, and search with AND
- **FR:filter.counts** (P1): Chip counts MUST reflect the other active filters and the search
  - **FR:filter.counts.same** (P1): The count of every tile (view, collection, repo, milestone, Sweep) MUST be the number of rows the list would show if that tile were picked, with the rest of the selection held fixed, and the header count MUST be the same function of the current selection; with several collections picked, a view tile MUST count the union once per PR; a pinned or snoozed row MUST count in none
  - **FR:filter.counts.one-source** (P1): Tiles and header MUST take their rows from the one function the list filters with A count MUST be the number of distinct PRs in its list, through one function (`countOf`): a leaf counts its rows, a parent is the sum of its leaves, a PR sits in one leaf of a view, and the rail badge, the group header, the page title, and the Focus path read the same function; the work totals of the host never set a group count. A seeded property test over 500 boards and every selection, and a scan that bans a local `.length` count in the nav, header, and rail, enforce it.
  - **FR:filter.counts.order** (P2): Chip order MUST use the unfiltered counts
  - **FR:filter.counts.zero** (P2): Page MUST keep a zero-count chip visible, in muted color at full strength with a dashed border
    - Page MUST NOT lower the opacity of the text

### FR:act: Set an action on a PR

Project Maintainer needs to pick what happens next on a PR in the row itself so that the board and the saved action never drift.

- **FR:act.select** (P1): Row MUST offer one action select
  > - @req FR:reactor/actions/set.kinds
  - **FR:act.select.kinds** (P1): Select MUST offer these options:
    - ✅ Done
    - 🔍 Review
    - 💤 Snooze
    - 👍 Approve
    - 🤖 Autopilot
    - ✋ Request changes
    - 🧹 Sweep
    - 🔬 Live test
    - 🔄 Refresh
    - 🪄 Assist
    - 💬 Comment
  - **FR:act.optimistic** (P1): Page MUST update a row at once from local state when the owner picks an action (the move and the working marker), before the host answers
  - **FR:act.optimistic.rollback** (P1): Page MUST put the row back and show a notice only when the host fails
  - **FR:act.optimistic.journal** (P1): Page MUST read the host's intent journal on load and show each pending or running intent as a working row, and read again while any remains
  - **FR:act.progress** (P1): Page MUST show a notice the moment the owner requests an AI action, naming the PR with a link to it, update it in place with the place and the wait reason of the host (queued, running, done, or failed), keep it in the inbox, and show a pressed state on every command button within 100 ms
    - **FR:act.progress.direct** (P1): A direct action, such as Hand off, MUST end when the host answers, and MUST NOT wait for a run
    - **FR:act.progress.once** (P1): Page MUST post the progress notice only when its state changes, so a notice the owner closed does not come back
  - ~~**FR:act.talk**~~: [deprecated: FR:act.chat] Select MUST show `Talk to agent` only when the PR has a local run with a session; it MUST open that session in Claude Desktop
  - **FR:act.chat** (P2): Select MUST show `Chat with agent` only when the PR has a local run with a session; it MUST open the in-app chat.
    > - @req FR:reactor/chat/open.entry
  - **FR:monitor.search.none** (P2): Monitoring MUST NOT show a search box.
  - **FR:act.select.applies** (P1): Select MUST list only what applies, at most 4 bar buttons and 11 list items: Review and Approve only on another author's PR, Sweep and Autopilot only on the owner's, and no label action the repo lacks or the PR already has, nor an Importance entry for a flag already applied
  - **FR:act.run-now** (P2): Page MUST offer Run now on a PR that waits in Queued for AI, as the first item of its action menu and as a primary icon button that shows on hover, and MUST send the action `run-now`
  - **FR:act.menu.shared** (P2): The PR actions MUST come from one component in the row and in the PR strip, as a Menu anchored to its trigger that never changes the layout, scrolls when it is taller than the window, and holds the importance flags in a submenu A menu item MUST be one line: no menu item in the app shows a second line of text; a note belongs in the tooltip.
  - **FR:popover.dismiss** (P1): Every custom popover MUST close on a press outside it (even one a handler stops), on Escape, when the focus leaves it, and when the window loses the focus, and MUST stay open for a press on the control that opened it
  - **FR:look.status.icon** (P1): Every warning, critical, info, and success mark MUST come from one StatusIcon: the warning triangle with an exclamation mark in the warning token, the critical circle with an exclamation mark in the critical token; no triangle is drawn or typed by hand
  - **FR:look.slider** (P1): Every slider MUST be the one RxSlider component, with the same track, fill, thumb, value label, and disabled look
  - **FR:look.consistency** (P1): A test over the UI source MUST fail on a new slider, status glyph, hex color or color keyword, menu item with no icon or a second line, outside-press listener, menu or tooltip, or Settings description that skips its shared component, and each failure names the component to use Every gap, padding, and margin MUST take a Genesis spacing token (2, 4, 8, 12, 16, 20, 24, 32 px); a value between the steps may only go down in number.
  - **FR:look.focus.popup** (P1): Every control that opens a menu, flyout, or popover MUST move the focus into it, close it on Esc, and give the focus back to the control; a test opens each popup control of the board and of Settings and checks all three.
  - **FR:look.cmdbar.icons** (P1): Every command in a command bar MUST show an icon with its label, and a test MUST fail when one has none
  - **FR:open.rows.queued.meta** (P2): A row in Queued for AI MUST keep its extras on one line (`look.rows.fit`), MUST show only what differs per row (who started it, whether Autopilot is approved, the rank), and MUST keep the cause the whole group shares in a tooltip
  - **FR:open.rows.queued.reason** (P2): A row in Queued for AI MUST say why it is next when the owner asked for it (You asked, or Running next at the head of the queue) or the PR has a release blocker or release priority label, and MUST word an Autopilot PR that is not yet approved and clean as Waiting for approval
  - **FR:act.select.bar** (P1): Select MUST open as a command bar of icon buttons over a short list, with a flat icon and a tooltip on each item, and MUST NOT offer Done
  - **FR:act.select.bar.keys** (P1): Left and Right MUST move along the bar, Down MUST move from the bar to the list, and Up from the first list item MUST return to the bar
      - **FR:act.select.single** (P2): When one command is left, the menu MUST show it as a normal item, with no command bar; the commands of a bar sit at its start edge.
      - **FR:act.select.signin** (P2): When AI actions are off because Claude Code is not signed in, the menu MUST offer a Sign in to Claude Code item that runs the sign-in of the Sweep flyout; for any other cause it keeps the reason as a line and offers its fix, else Open settings. No disabled item with a reason is a dead end.
      - **FR:act.select.pane** (P1): A menu or submenu beside the browser pane MUST stay inside the board column: its flip and overflow boundary is the column, so a submenu that would cross the pane edge opens on the other side. It MUST NOT rely on a hover hint that the pane would clip.
      - **FR:act.select.importance** (P1): The Importance submenu MUST mark the label the PR has; a pick of another MUST swap it in one host step (`replaces`), with the row showing the swap at once; a pick of the current one clears it. A PR with the live test label MUST show Remove live test in place of Live test.
      - **FR:act.select.importance.state** (P2): The Importance submenu MUST show each choice as a radio item, mark the current one with a check, and offer Remove importance while one is set
  - **FR:act.select.groups** (P1): Select MUST group its items with dividers only; see FR:act.select.bar
  - **FR:act.select.labels** (P1): Select MUST offer Autopilot, Live test, and the release options (⛔ Release: Blocker, ⭐ Release: Priority, 🍒 Release: Stretch, between Refresh and Assist) only for a row whose `labelActions` holds that kind, and MUST leave each one out while the repo's labels are unknown
    > - @req FR:reactor/queue/rows.labels
    > - @req FR:reactor/actions/label.name.missing
    - **FR:act.select.labels.sections** (P2): Select MUST NOT show a divider or section with no option in it
  - **FR:act.select.shape** (P2): Select MUST show only an icon, with no border and no resting background, in a 24px column
    - The icon is the flat Fluent icon of the set action, never an emoji, or the horizontal ellipsis (Fluent MoreHorizontal) when none is set; hover and open show a subtle fill
    - Settings row menus use the same borderless ellipsis button
    - **FR:act.select.shape.target** (P2): Select MUST be at least 24px tall
    - **FR:act.select.shape.dim** (P3): Select MUST show at 55% opacity until hover, focus, or an action or comment is set
  - **FR:act.select.title** (P3): Select MUST show `Set an action on this PR` on hover, and take `Action` as its name
  - **FR:act.select.words** (P2): Each menu option MUST show a flat monochrome Fluent icon (no emoji) and its full name on one line, in the standard menu look, with the one-line description in its tooltip and none below the name; the Refresh option MUST say what it does, `Read this PR again from GitHub now`
  - **FR:act.select.on** (P3): Row MUST highlight the select while an action or a comment is set
  - **FR:act.select.clear** (P2): Select MUST show `Clear {action}` with a Dismiss icon as its first option while an action is set
- **FR:act.comment** (P1): Page MUST open a message box on Message agent and save it on `Cmd+Enter` or `Ctrl+Enter`
  > - @req FR:reactor/actions/comment.@http
  - **FR:act.comment.edit** (P2): Row MUST show a saved comment with Edit and Clear
  - **FR:act.comment.keep** (P2): Row MUST stay open while the owner types
  - **FR:act.comment.box** (P2): The open comment box MUST fill the row width and offer Save, Cancel, and Clear
    - **FR:act.comment.box.text** (P3): The box MUST show three lines and the hint `Write a message for the agent on this PR`
    - **FR:act.comment.resize** (P3): The comment box MUST resize vertically by drag, and a box opened later in the session MUST open at the height the owner last dragged it to.
    - **FR:act.comment.box.clear** (P3): The box MUST offer Clear only for a saved comment
  - **FR:act.comment.label** (P3): The select MUST read `Message`, or `Edit message` when a message exists, with a comment icon
  - **FR:act.comment.coexist** (P2): Page MUST keep a saved comment when the owner picks an action
    - Page MUST also keep an action when the owner saves a comment
  - **FR:act.comment.draft** (P1): Page MUST save the draft of a comment on each keystroke, at most 400 ms later
    - **FR:act.comment.draft.restore** (P1): Page MUST reopen a row with a draft in edit mode after a refresh or a restart
    - **FR:act.comment.draft.drop** (P2): Page MUST discard the draft on Save, Cancel, and Clear
- **FR:act.open** (P1): Page MUST open every PR link through the host, never through the page
- **FR:act.mark** (P2): Page MUST confirm each mark with a notice (`FR:notify`)
  - **FR:act.mark.text** (P2): Notice MUST say what the host did, such as `Added Release: Blocker ⛔ to {repo} #{n}.`, with an Undo button when the action can be undone
  - **FR:act.mark.undo** (P2): Page MUST undo the action on Undo: it removes an added label, adds a removed one, and clears a snooze or a queued request
  - **FR:act.mark.live** (P2): Notice MUST show in a status region that screen readers announce, and an error notice in an alert region
  - **FR:act.mark.group** (P2): Page MUST move a row to Queued for AI as soon as the owner queues a request or a comment, and to Snoozed as soon as the owner snoozes it
- **FR:act.nomerge** (P1): Page MUST NOT merge or close a PR itself in any host
- **FR:act.now** (P1): Page MUST send an action to the host as soon as the owner picks it, and MUST NOT offer a Run button
  - **FR:act.now.busy** (P2): Page MUST show the row as working until the host answers, and MUST NOT send a second action for it meanwhile
  - **FR:act.now.error** (P1): Page MUST show the host's message in an alert line when an action fails, and MUST put the row back as it was
  - **FR:act.now.flag** (P2): Select MUST offer `Remove {name}` in place of the label action when the row has the flag
  - **FR:act.now.approve** (P1): Page MUST ask the owner to confirm before it sends Approve
  - **FR:act.now.handoff** (P2): Page MUST show a hand-off as done at once, and MUST NOT show it as a request that waits for a run
- **FR:act.bot** (P1): A bot PR MUST offer one split action, `Approve and merge` first and `Approve only` after, with no separate Autopilot; a taken-over PR that changed after the approval MUST say `Approve again`
  - **FR:act.request** (P1): The action menu MUST offer `Request changes` (flat icon) only on the PR of another person in Recommend: Request changes; Page MUST ask the owner to confirm first, send `{kind: 'request-changes'}`, show the host message, and not hold the PR.
    > - @req FR:reactor/actions/approve.review

### FR:cta: Read one action on each Needs decision row

Project Maintainer needs each Needs decision row to show one clear action so that the group reads as a list, not as a row of buttons.

- **FR:cta.one** (P1): Page MUST show exactly one primary button on a Needs decision row: `Answer n` for a row with n open questions, and `Review` for any other row
  - **FR:cta.one.followup** (P1): A suggested task row MUST show `Review` as its primary button
- **FR:cta.details** (P1): Page MUST show every other action of the row, such as `Start`, `Dismiss`, `Reply`, and `I will handle it myself`, in the details of the row and in the PR strip, and MUST NOT show them in the row
  - **FR:cta.details.same** (P1): The details and the strip MUST run each action with the same effect as before
- **FR:cta.answer** (P1): Page MUST show the row button `Answer` at all times, with no hover, focus, or selection
- ~~**FR:cta.group**~~: [deprecated: FR:cta.answer] (P1): Page MUST show the row button `Answer` only on hover, focus, or selection of the row
  - **FR:cta.group.none** (P1): Page MUST NOT show a text button in a group header, as the Focus icon starts Focus on the group
- **FR:cta.split** (P1): Page MUST show the Focus split button in the command bar, next to `Refresh`
- **FR:cta.clutter** (P2): Page MUST show no more than one button and the action select in a row of the group

### FR:read: Read a PR beside the board

Project Maintainer needs a clicked PR to open beside the list so that they read it without losing their place.

- **FR:read.@host** (P1): Interface: `host.open(url, how)`, where `how` is `pane` or `external`
  - `pane` loads a `github.com` address in the attached pane
  - `external` opens the address in the default browser
  - Allowed addresses: `github.com`, `claude:` session links, and loopback server links
- **FR:read.input** (P1): Pane (@req FR:$queue-host) — the optional `pane` object of the host
- **FR:read.click** (P1): Page MUST call `host.open` with `pane` when the owner clicks a PR number
  - **FR:read.click.focus** (P2): Page MUST keep the focus on the board after the call
  - **FR:read.click.external** (P1): Page MUST call `host.open` with `external` on `Cmd`-click, `Ctrl`-click, or middle-click
  - **FR:read.click.row** (P2): Page MUST NOT toggle the row details on a PR number click
- **FR:read.links** (P2): Page MUST open the repo links and the Filtered links the same way
- **FR:read.toolbar** (P1): Page MUST draw the pane toolbar in the board window from the state of `host.pane`
  - **FR:read.toolbar.bounds** (P1): Page MUST tell the host where the pane area is, on every resize and divider move
    - Page MUST send the bounds at most once per animation frame
- **FR:read.active** (P1): Page MUST mark the row of the PR the pane shows
  - **FR:read.active.look** (P2): Row MUST show a 3px accent bar on its left edge and a tinted background
  - **FR:read.active.aria** (P2): Row MUST set `aria-current`
  - **FR:read.active.scroll** (P3): Page MUST scroll the row into view only after a keyboard move
- **FR:read.viewed** (P3): Page MUST show the number of a PR it loaded in muted color until the PR updates
  - **FR:read.viewed.bold** (P2): Page MUST show the line of a PR that updated after the view in semibold, its number and title included, like an unread email, with no dot and no shift of a column, and MUST say `Updated since you opened it` in the row tooltip and to a screen reader
  - **FR:read.viewed.keep** (P3): Page MUST save each view as `owner/repo#n` with the update time
- **FR:read.web** (P2): Page MUST open the address in a new tab with `noopener` when the host has no pane
  - Page MUST NOT swallow the click
- **FR:read.act** (P3): Page MUST reload the pane after an action that changes GitHub (Approve, a label, Autopilot) when the pane shows that PR
- **FR:read.layer** (P1): Page MUST keep the pane in view while the cheat sheet or a confirm list is open, and open them in the region beside the pane
  - **FR:read.layer.menu** (P2): Page MUST open every menu inside the board column

### FR:keys: Triage from the keyboard

Project Maintainer needs every board action on the keyboard so that they clear the list without the pointer.

- ~~**FR:keys.@keys**~~: [deprecated: FR:keys.mod] Interface: single keys, active while no text field has the focus and no modifier is held
- **FR:keys.mod** (P0): The board MUST act only on a key held with `Cmd` (`Ctrl` off macOS), on `Esc`, or on a key of the control that has the focus: a single key from the page MUST never act, move, or open anything
- **FR:keys.sheet** (P1): `Cmd+/` MUST open the cheat sheet
- **FR:keys.advertise** (P1): Page MUST list shortcuts in exactly two places: the Keyboard shortcuts dialog (`Cmd+/` and a menu entry), and a native-style accelerator at the right of a menu item whose exact command has one; no tooltip, label, hint line, or key chip elsewhere shows a key
- **FR:keys.rows** (P1): Page MUST keep one row in the tab order
  - ~~**FR:keys.rows.move**~~: [deprecated: FR:keys.rows.arrows] Page MUST move the focus between rows with `j` and `k`, or `Down` and `Up`
  - **FR:keys.rows.arrows** (P1): `Down` and `Up` MUST move the focus between rows only while a row has the focus
  - **FR:keys.rows.closed** (P2): Page MUST skip the rows of a closed group or sub-group, and every row that takes no focus
  - **FR:keys.rows.ring** (P2): Row MUST show a 2px accent focus ring
- **FR:keys.open** (P1): `Enter` on a focused row MUST load its PR in the pane
  - ~~**FR:keys.open.external**~~: [deprecated: FR:keys.mod] `o` MUST open the PR in the default browser
- **FR:keys.details** (P1): `Space` and `Right` on a focused row MUST open its details
  - **FR:keys.details.close** (P1): `Left` on a focused row MUST close its details
  - **FR:keys.details.toggle** (P2): `Space` on a focused row MUST close open details
- ~~**FR:keys.action**~~: [deprecated: FR:keys.mod] `a` MUST open the action select of the focused row
- ~~**FR:keys.comment**~~: [deprecated: FR:keys.mod] `c` MUST open the comment box of the focused row
- ~~**FR:keys.search**~~: [deprecated: FR:filter.search.keys] `/` MUST focus the search field
- ~~**FR:keys.scope**~~: [deprecated: FR:keys.mod] `s` MUST focus the scope rail
- ~~**FR:keys.group**~~: [deprecated: FR:keys.mod] `g` then a digit from 1 to 6 MUST move the focus to the first row of that group, in Flat and in Layered
  - Groups 1 to 6 are Recommend: Approve, Needs decision, Recommend: Request changes, Needs live test, Needs Autopilot Approved, and Needs Autopilot Waiting for reviewers
  - ~~**FR:keys.group.open**~~: [deprecated: FR:keys.mod] Page MUST open a closed group it jumps to
- **FR:keys.escape** (P2): `Esc` MUST clear the search first, then close an open menu
- ~~**FR:keys.help**~~: [deprecated: FR:keys.sheet] `?` MUST open a cheat sheet that lists these keys
  - **FR:look.dialog.fit** (P2): Every dialog MUST keep a 16px margin from each edge of the window, and be at most 600px wide, unless its own rule sets a size
  - **FR:look.perf** (P2): A change to one row MUST draw that row alone on a board of 400 PRs. A row MUST open in under 100ms
  - **FR:look.perf.chunks** (P2): A view of more than 100 PRs MUST draw its first 100 rows at once and the rest in chunks, so a switch of view answers in under 100ms
  - **FR:look.copy** (P2): Every string MUST follow one rule set. It uses one ellipsis character and an en dash. It writes PR and Autopilot as shown, says select and not click, and has no exclamation mark
  - **FR:look.time** (P2): Every time, date, and count MUST come from one formatter: the 24-hour clock (`16:05`), the short month (`Dec 28`, with the year only for another year), and thousands separators (`12,345`). A component MUST NOT call `toLocale*` or read the hours itself.
  - **FR:look.a11y** (P2): Every control MUST have a name. The board MUST have one main landmark. Heading levels MUST NOT skip a level
  - **FR:notify.fail** (P2): A failure that one action causes MUST show as one keyed error notice and MUST NOT show as inline text. Only the check of a field, a step of a dialog, and a state stay inline
  - **FR:ui.pr-ref** (P1): Every text that names a PR MUST read `{alias} {n}`, for example `API 36`, built by the one shared `prRef` function, and MUST NOT show `#{n}`. A consistency test fails on a hand-built `#{n}` in a user-visible string of the UI or the host. GitHub addresses and code comments stay as they are.
  - **FR:ui.confirm** (P1): Every confirmation, such as the cost note of a Loop, Approve, Request changes, Hand off, Stop, and Force stop, MUST open as one shared popover directly below the command that asked, with a pointer to it, a main button, and Cancel. A confirm of a command above the pane MUST open in the pane layer, over the pane, never pushed aside onto the board (`app/pane.cover` shows the picture of the pane under it). Esc and a click outside MUST cancel, the focus MUST return to the command, and the popover MUST cover the pane like any popover. A dialog stays only for a form, a wizard, or a picker, and for what a menu of the operating system raises. A consistency test fails on any other `Dialog`.
  - **FR:ui.link.menu** (P2): A right-click, the menu key, or Shift+F10 on any link to a PR, or on a row of the board, MUST open a menu with Copy GitHub link (the PR address to the clipboard) and Open on GitHub (the default browser); text fields, other links, and selected words MUST keep the menu of the browser, and Esc MUST return the focus
  - **FR:notify.reason** (P1): A failed, stopped, or not started run MUST always show a reason: the reason of the host, else the last reason it logged, else `No reason given. Try again.`. A text of `No reason recorded` MUST NOT ship, and a consistency test fails on it.
  - **FR:notify.group.reason** (P1): A group of failures MUST show the most common reason that the host gives (`groupReason`) under its title `{title} · {n} times`, so the group says what failed.
  - **FR:look.dialog.focus** (P2): When a dialog closes, the focus MUST return to the control that opened it
  - **FR:look.narrow** (P2): At 360px wide the command bar MUST fit the window, with the search shrinking to the space left
  - **FR:keys.help.size** (P3): Cheat sheet MUST be a dialog 480px wide
  - **FR:keys.help.close** (P2): `Esc` MUST close the cheat sheet and return the focus to the row
  - **FR:keys.help.layer** (P1): Page MUST keep the pane in view while the cheat sheet is open, with the sheet centered on the region beside the pane
- **FR:keys.settings** (P2): `Cmd+,` or `Ctrl+,` MUST open Settings
  - **FR:keys.settings.help** (P3): Cheat sheet MUST list that key
- **FR:keys.names** (P2): Page MUST write each key beside its action in the menu it opens

### FR:state: Know when the board is loading, failed, old, or limited

Project Maintainer needs to see what the page is doing so that a slow or failed read never looks like an empty board.

- **FR:state.loading** (P2): Page MUST show a loading line until the first queue arrives
  - **FR:state.loading.step** (P1): Page MUST show the step the host reports in the loading line
    - Steps: signing in, listing PRs for each owner (n of m), reading each PR (n of m), reading details
    - **FR:state.loading.step.poll** (P2): Page MUST ask the host for the step once a second while it loads
  - **FR:state.loading.own** (P1): Page MUST say that only the owner's own repos are read, when the host reports it
    - **FR:state.loading.own.how** (P1): Page MUST say in that line how to add owners
    - ~~**FR:state.loading.own.states**~~: [deprecated: FR:state.loading.own.screens] (P1): Page MUST show that line in the loading, error, and empty states
    - **FR:state.loading.own.screens** (P1): Page MUST show that line in the loading, error, and empty states, and MUST NOT show it on the first-run screen (`FR:open.empty.first`)
- **FR:state.limit** (P1): Page MUST show a banner when the queue carries a rate limit time
  - **FR:state.limit.place** (P3): Page MUST put the banner under the header
  - **FR:state.limit.text** (P1): Banner MUST read `GitHub rate limit reached. Reads resume at HH:MM.`
  - **FR:state.limit.queue** (P1): Page MUST keep showing the queue below the banner
- **FR:state.error** (P2): Page MUST show the host's error message when the read fails
  - **FR:state.error.retry** (P2): Page MUST offer a retry button beside the message
  - **FR:state.error.keep** (P1): Page MUST keep the loaded board when a later read fails, and MUST show the failure as the notice of `FR:state.refresh.error`, whose `Try again` reads again
    - **FR:state.error.keep.clear** (P1): Page MUST clear that notice when a read succeeds
  - **FR:state.crash** (P1): A render error in a panel (the rail, the chat, Settings, Focus, the setup dialog) MUST show a plain card in that panel with `Try again`, and leave the rest of the window working. A failure of the whole page MUST show the same card with `Reload` too. The card MUST NOT show the error text.
- **FR:state.live** (P2): Page MUST re-read the queue when the host signals a change
  - **FR:state.live.quiet** (P2): Page MUST draw nothing when a re-read gives the same list apart from its read time, MUST NOT read actions and banners again then unless an action is pending, and MUST redraw for age labels once a minute
- **FR:state.refresh** (P2): Page MUST offer one Refresh icon button in the top bar that asks the host to read GitHub again, and no other refresh button anywhere; it is read-only, uses no AI, and works while Auto-sweep is disabled; its label never says Run
  - **FR:state.refresh.place** (P1): Refresh MUST sit directly after the title, the subtitle, and the clear-filters button, and not in the right group
  - **FR:state.refresh.scope** (P1): Refresh MUST act on the current view: with a filter on, it MUST send the PRs of the view (`owner/repo#n`) so the host reads the repos once and then the changed PRs of the view first; with no filter it MUST refresh the whole board; with milestones selected it MUST also send their names, so the whole milestone is read
  - **FR:state.refresh.tip** (P3): Button MUST show `Refresh from GitHub · updated {age} ago` on hover, and turn while the host reads; its tooltip MUST name the modifier-click
  - **FR:state.refresh.result** (P1): Page MUST say what a refresh did as a notice, never as text in the command bar: `Updated {time}` with `+{n} new, {n} updated, {n} gone` when the queue changed, and `Already up to date (read {age} ago)` when the host read nothing or found no change
  - **FR:state.refresh.panel** (P2): Page MUST open a flyout under the Refresh button on a Shift-, Ctrl-, or Cmd-click or the Down arrow, with the time and result or error of the last refresh and Open log and Reveal log buttons, and a plain click MUST still refresh
  - **FR:state.refresh.error** (P1): Page MUST show a failed refresh as one notice per cause (the same cause twice is one notice) in a short sentence that names the host message, or the reset time when GitHub rate limits reads, with a Retry action, and MUST clear the notice when a refresh succeeds; it never fails silently
- **FR:state.age** (P2): Page MUST show when the queue was last read, with its relative age

### FR:banner: See what needs attention before the list

Project Maintainer needs a problem that affects many PRs to show above the list so that they see it before they work a row.

- **FR:banner.input** (P2): Banners (@req FR:reactor/queue-feed/$banner) — from the host, none when the list is empty
- **FR:banner.show** (P2): Page MUST show no banner when the host has none
  - **FR:banner.show.place** (P3): Page MUST put the banner between the header and the subtitle, above the sticky bar
  - **FR:banner.show.role** (P3): Banner MUST be a status region
- **FR:banner.line** (P2): Banner MUST show one line with the first title cut to fit, and `+n more · details` for the rest
- **FR:banner.toggle** (P2): Banner MUST open and close its body on a click, `Enter`, or `Space`
  - **FR:banner.toggle.aria** (P2): Banner MUST set `aria-expanded`
- **FR:banner.body** (P2): The open body MUST list each banner with its icon, title, detail paragraphs, and `Affected:` PR links
  - **FR:banner.body.link** (P3): Page MUST open each affected PR through the host, in the pane
- **FR:banner.severity** (P2): Banner MUST show 🛑 for critical, ⚠️ for warning, and ℹ️ for info, each in its own color
  - **FR:banner.severity.color** (P3): Banner MUST take the colors from Genesis status values, in light and dark

### FR:keep: Keep my place

Project Maintainer needs the page to stay as they left it so that a refresh or a restart never undoes their view.

- **FR:keep.save** (P1): Page MUST save the state of the board:
  - Which groups are open
  - Which rows show details
  - The repo and milestone selections, and the pinned milestones
  - The Needs me toggle
  - The comment drafts
  - The viewed PRs
- **FR:keep.defaults** (P1): Page MUST open only the Recommend: Approve, Recommend: Request changes, Needs decision, and Needs live test groups, and the parents that hold them, on first load
  - **FR:keep.defaults.queued** (P1): Page MUST show the Queued for AI group collapsed until the owner opens it, in both layouts, and keep the owner's choice
  - **FR:keep.defaults.top** (P1): Page MUST apply those defaults only to top-level groups: the parents and the groups with no parent in Nested, and every group in Grouped
  - **FR:keep.defaults.sub** (P1): Page MUST open each sub-group of a parent by default in Nested
- **FR:keep.owner** (P1): Page MUST change an open or closed group only on the owner's own toggle
  - **FR:keep.owner.only** (P1): Page MUST save the open state of a group, a sub-group included, only when the owner toggles it, by group id, and MUST use the default for each group the owner never toggled
  - **FR:keep.owner.layout** (P1): Page MUST keep each toggle across a refresh, a restart, and a switch between Nested and Grouped
  - **FR:keep.owner.migrate** (P2): Page MUST drop once each saved open state that an older build wrote as a default, so only the owner's own toggles stay
  - A refresh, a filter, or a PR change never changes it
  - **FR:keep.filters** (P1): Page MUST keep every group as it was when the Needs me toggle, a repo, a milestone, or the search changes; a group with no row stays hidden, not collapsed
- **FR:keep.restore** (P1): Page MUST restore the saved state on the next start

### FR:settings: Choose what the board reads and how it looks

Project Maintainer needs to set up and change every collection, owner, repo, name, and icon from the app so that the board matches their work and they never edit the policy file by hand.

- **FR:settings.@view** (P1): Interface: one Settings view inside the main window, in place of the board and the pane
  - **FR:settings.@page.open** (P1): Page MUST open Settings from the top bar Settings button, the footer link, or the own-repos line
  - **FR:settings.@page.keys** (P1): Shell MUST open Settings from the app menu and from `Cmd+,` or `Ctrl+,`
  - **FR:settings.@view.done** (P1): Page MUST close Settings with a Done button, `Esc`, or `Cmd+,` or `Ctrl+,`, and show the board and the pane as they were
  - **FR:settings.@view.single** (P1): Page MUST show every setting on one scrolling page, with no tabs, no pages, and no setting outside the app
  - **FR:settings.@view.bar** (P2): Page MUST keep the top bar and the rail while Settings shows, with a Back button and the title `Settings` in the top bar, and the search box filtering the repos and collections
  - **FR:settings.account** (P1): Page MUST show the Account first in Settings as one container in one row: the signed-in avatar, the login over a one-line source of the sign-in (`GITHUB_TOKEN`, `GitHub CLI`, or `Reactor sign-in`), and one `⋯` menu button at the right edge, with no box inside the container
    - **FR:settings.account.menu** (P1): The `⋯` menu MUST hold Switch account, Sign out, and a Token source item that opens a submenu, each with an icon
    - **FR:settings.account.source** (P2): The Token source submenu MUST list Automatic and each source, mark the current pick with a check, disable a source that holds no token, and say in one line the order in which sources are tried
    - **FR:settings.account.signout** (P2): Sign out MUST clear the sign-in the pane holds, and MUST say when the token comes from `GITHUB_TOKEN` or the GitHub CLI so the owner can end it there
  - **FR:settings.order** (P2): Page MUST order the Settings sections Account, Appearance, Collections, Sweep, Logs, and About; `Catalyst repos` and `Other repos` are folded blocks of the Sweep card, not sections
  - **FR:settings.nest** (P2): Every nested block in Settings (the repos of a collection, the Sweep blocks, the commands, the Catalyst groups, and a warning inside one of them) MUST start at the left edge of the text that follows the chevron of its parent row, by one shared indent
    - **FR:settings.nest.group** (P2): A repo row under a collection header in the Catalyst repos block MUST start at the left edge of the collection name text, not of its icon, by the same shared indent
  - **FR:settings.log** (P3): Page MUST show one `Diagnostics` row under `Logs` with an Open log button and a Reveal button, and MUST NOT list log entries
- **FR:settings.input** (P1): Policy (@req FR:$queue-host) — the optional `policy` and `searchRepos` calls of the host
  > - @req FR:reactor/queue-feed/edit.@http
- **FR:settings.edit** (P1): Page MUST let the owner edit every value it shows: collection names, sources, repo names, icons, flags, and the order of the collections
- **FR:settings.structure** (P1): Page MUST show the board's structure as collections holding repos; the Includes of a collection (owners, `owner/repo` entries, and wildcards) feed repos in
  - Hierarchy: collection, then repo
  - **FR:settings.structure.name** (P1): Page MUST let the owner rename a collection in place: click the name, `Enter` saves, `Esc` cancels, empty reverts
    - A collection that the policy does not name shows under its owner's name; renaming it saves a named collection
    > - @req FR:reactor/queue/policy.projects.default
  - **FR:settings.structure.collapse** (P2): Page MUST show every collection collapsed with the emoji of its repos, expand a match of the search, and keep the open state
    - **FR:settings.structure.row** (P2): Page MUST open or close a collection on a click anywhere in its header row, and close its Includes editor when the collection closes
    - **FR:settings.structure.count** (P3): Page MUST show on each collection row how many of its repos are on the board, as `{n} of {total} repos` (`{n} of 1 repo` for one), where `n` counts the repos that are included
    - **FR:settings.structure.strip** (P3): Page MUST show the repo icons of a collection as an overlapping stack of bare icons (-4px overlap, no container, tile, or ring), right-aligned on the collection row before the switch
  - **FR:settings.structure.icon** (P2): Page MUST let the owner set a collection icon, kept in `queue.collection-icons`
  - **FR:settings.structure.show** (P2): Page MUST show a Show on board switch on each collection that sets all its repos, with a mixed state
  - **FR:settings.structure.order** (P3): Page MAY order the collections with move up and move down
    > - @req FR:reactor/queue/policy.projects
  - **FR:settings.structure.new** (P2): Page MUST offer New collection, which adds a named collection with no source
  - **FR:settings.structure.remove** (P2): Page MUST offer Delete collection, which returns its sources to the collection of their owner, with Undo
  - **FR:settings.structure.move** (P2): Page MUST offer Move to collection on each repo
  - **FR:settings.structure.once** (P1): Page MUST list an owner, a repo, and a collection once
- **FR:settings.includes** (P2): Page MUST offer Includes on each collection: the owners, `owner/repo` entries, and wildcard entries that feed it, saved in `queue.owners` and in the collection
  > - @req FR:reactor/queue/policy.owners
  - **FR:settings.includes.add** (P1): Page MUST add an entry from one field that takes an owner, an `owner/repo`, a wildcard, or a search of GitHub, and show who the board reads as
  - **FR:settings.includes.wildcard** (P2): Page MUST accept `*` in an entry, and MUST say in the hint that an entry with `*` matches the repos the board already knows
    > - @req FR:reactor/queue/policy.projects.wildcard
    > - @req FR:reactor/queue/policy.owners.wildcard
  - **FR:settings.includes.duplicate** (P2): Page MUST show `Already in this collection` under the field, with the field in the error state, for an entry the collection has, and save nothing
  - **FR:settings.includes.edit** (P2): Page MUST edit an entry in place on a click: `Enter` saves, `Esc` cancels
  - **FR:settings.includes.close** (P2): Page MUST put a Close button at the top right of the Includes editor, and close it on `Esc`
  - **FR:settings.includes.remove** (P2): Page MUST remove an entry with its own button, with Undo
- **FR:settings.repos** (P1): Page MUST list each repo under its collection, with its icon, its display name, its `owner/repo`, its open count, an Include switch, and a menu
  - **FR:settings.repos.board** (P1): Page MUST list every repo that has a row on the board, in the collection of its row, even when no policy entry names the repo, so the owner can exclude a repo that an owner entry brings in, and a collection switch MUST cover all of them
  - **FR:settings.repos.columns** (P2): Page MUST align the name, the `owner/repo`, and the open count in columns that line up across the rows of a collection
  - **FR:settings.repos.order** (P2): Page MUST list shown repos before hidden repos, then by open count, highest first, then by display name, and MUST NOT move a repo while the collection is open; the list sorts again when the collection opens or the view changes
  - **FR:settings.repos.count** (P2): Page MUST keep the open count visible on a repo that is hidden from the board
  - **FR:settings.align** (P2): Page MUST right-align the switch and the menu of every collection row and repo row in the same columns
  - **FR:settings.repos.name** (P1): Page MUST let the owner edit the display name of each repo, saved in `queue.names`, and restore the repo name when the field is empty
    > - @req FR:reactor/queue/policy.names
  - **FR:settings.repos.search** (P1): Page MUST filter the list by name as the owner types
  - **FR:settings.repos.show** (P2): Page MUST offer the views All, Included, and Excluded
  - **FR:settings.repos.include** (P1): Page MUST offer an Include switch for each repo
    - Page MUST save a repo that the owner switches off in `queue.exclude-repos`
    > - @req FR:reactor/queue/mine.excluded
  - **FR:settings.repos.icon** (P1): Page MUST offer an icon picker for each repo that saves the choice in `queue.emoji`
    - **FR:settings.repos.icon.default** (P2): Picker MUST offer `Use default`, which removes the saved icon
    - **FR:settings.repos.icon.set** (P1): Picker MUST offer the Fluent icons first, in categories with a search, and the whole emoji set on a second tab; an icon MUST save as `fluent:Name` and an emoji as itself, so an emoji saved before still shows
    - **FR:settings.repos.icon.emoji** (P2): Picker MUST offer the emoji tab in categories with a tab for each and a search, with no Recent list and no paste field
      - **FR:settings.repos.icon.emoji.drawable** (P3): Picker MUST hide an emoji that the system font cannot draw
    - **FR:settings.repos.icon.keys** (P3): Picker MUST enter the grid on `ArrowDown` from the search field, move with the arrow keys, pick on `Enter`, and close on `Esc`
    - **FR:settings.repos.icon.focus** (P3): Picker MUST show the focus ring of a cell whole, with no clipping
  - **FR:settings.repos.add** (P1): Page MUST add a repo from a search of GitHub or an `owner/repo` entry, into the collection the owner picks
    - Page MUST save the added repo in `queue.owners`
  - **FR:settings.repos.remove** (P2): Page MUST offer Remove only for a repo the owner added by hand
    - **FR:settings.repos.remove.owner** (P2): Page MUST offer Exclude, not Remove, for a repo that an owner entry brings in
- ~~**FR:settings.layout**~~: [deprecated: FR:open.list] Page MUST offer a `Groups` setting of `Layered` and `Flat` under its own `Board` section, as the same segmented control and row spacing as Theme, with an info icon beside the label whose tooltip holds the description (reachable by keyboard), defaulting to Layered; the choice applies to the board at once and persists
  - ~~**FR:settings.layout.guide**~~: [deprecated: FR:open.list.guide] The balloon of the `Groups` info icon MUST also hold a `What are the groups?` link that opens the groups guide (`FR:guide`)
  - ~~**FR:settings.layout.keep**~~: [deprecated: FR:open.list.keep] Page MUST save the choice with the page state, so it holds across restarts and in a browser
- **FR:settings.menus** (P2): Every menu in Settings MUST give each of its items an icon when any item has one
- **FR:settings.autopilot.enable.confirm** (P2): `Enable Autopilot…` MUST open a confirm dialog that shows the name, color, and description of the label it creates, and MUST create nothing until the owner confirms
- **FR:settings.autopilot.enable.done** (P2): After the label is created, Page MUST treat the repo as one that supports Autopilot; when it fails, Page MUST show the reason
- **FR:settings.commands.repos** (P2): Page MUST offer a folded `Other repos` block in the Sweep card with one row for each non-Catalyst repo on the board that a collection names, holding that repo's Sweep, Review, and Update fields
  > - @req FR:reactor/actions/dispatch.command.repo
  - **FR:settings.commands.repos.menu** (P1): Each repo of the block MUST hold a `⋯` menu at its right with `Install Catalyst…` and, for a repo that does not have the Autopilot label, `Enable Autopilot…` (`FR:settings.autopilot.enable.confirm`), each with an icon; a repo without the Autopilot label MUST say `No Autopilot` on its row
    - **FR:settings.commands.repos.install** (P1): `Install Catalyst…` MUST ask the owner to confirm, show progress, and then link to the pull request that the host opened; while the host cannot install, the item MUST stay in the menu, off, with the reason
      - **FR:settings.commands.repos.install.labels** (P2): The confirm dialog MUST offer `Apply recommended labels`, on by default, with a hint that labels change on GitHub when the install runs; after the run, Page MUST list each label that failed with its reason under the pull request link
      - **FR:settings.commands.repos.install.pm** (P2): The install confirm dialog MUST offer the package manager (npm, pnpm, Yarn, or Bun), default to the one the host found for the repo, else for its owner, else npm, say where the default came from, and pass the pick to the host
  - **FR:settings.commands.fallback** (P2): Each empty field MUST fill in no default command and MUST say that the built-in guidance runs in its place: an empty Sweep runs Update on the owner's PRs and Review on the PRs of others, and an empty Review or Update runs the bundled generic guidance
    > - @req FR:reactor/actions/dispatch.command.fallback
  - **FR:settings.commands.hint** (P3): Page MUST say in one short line across the full width that `{pr}` and `{repo}` fill in, that `;` separates steps, and that a field left empty uses the built-in guidance, with the full words in an info tooltip
  - **FR:settings.commands.none** (P3): Page MUST say so in one line, with no table, when no repo in a collection lacks Catalyst or none is read yet
  - **FR:settings.commands.suggest** (P2): Each field MUST be a combobox that offers the commands and skills the owner has (found by the host) and still takes free text
    - **FR:settings.commands.suggest.source** (P2): The options MUST sit under a header for their source, in this order: `This repo`, `Your commands`, `Plugins`, `Built-in`; a name MUST show once, under the first source that has it, and a source with no option MUST NOT show
    - **FR:settings.commands.suggest.platform** (P2): The block MUST name every agent platform the suggestions come from, and an option that only a platform Reactor cannot run yet has MUST carry a `Cannot run yet` tag with the reason in its tooltip; Page MUST NOT say that Reactor works with one platform only
    - **FR:settings.commands.suggest.clone** (P2): Each repo row MUST NOT say where its commands are read from; when the host found no local clone, the row MUST say so with the fix
    - **FR:settings.commands.suggest.free** (P1): Text the owner typed MUST stay when the field loses focus or the owner presses Tab, even when an option is highlighted; only Enter or a click picks an option
- **FR:settings.install.state** (P1): A row of `Other repos` MUST show the install state of the repo in place of `Install`: `Install PR open` with a link that opens the PR inside Reactor; `Install branch exists, no PR` with `Open PR`, which reuses the branch; and `Install` only when neither is there, so Page never offers an install that fails; a merged or closed PR shows no state
  - **FR:settings.install.refresh** (P1): The `⋯` menu of each row MUST offer `Refresh` with its icon, which reads the repo again and shows the new state; a repo that now has Catalyst leaves `Other repos`
- **FR:settings.health** (P2): Page MUST show a `Catalyst repos` block in the Sweep card, folded by default behind a row with its own chevron and a one-line summary of what needs the owner (repos to upgrade, and Catalyst repos without Autopilot), or that all is well; it MUST NOT list or count a repo that does not use Catalyst, which `Other repos` holds (`FR:settings.commands.repos`)
  - **FR:settings.health.size** (P2): The block MUST keep the same height while it reads as when it shows its rows, with placeholder rows in place of the rows it waits for
  - **FR:settings.health.autopilot** (P2): The block MUST list each Catalyst repo that the host says does not have the Autopilot label under `Without Autopilot`, with `Upgrade` (`FR:settings.catalyst.upgrade`) and an info icon whose words are `Upgrade adds the Autopilot label again.`; Collections MUST show no Autopilot state or action
- **FR:settings.catalyst** (P2): Page MUST show, in the Catalyst repos block, one row for each Catalyst repo, named by its friendly name, in two groups: `Needs upgrade`, open by default, and `Up to date`, folded by default; each group is a row with its own chevron, and an empty group MUST NOT show
  - **FR:settings.catalyst.cols** (P2): Each repo row MUST use fixed-width columns for its name, the version it has installed, its action, and its `⋯` menu, last, so each column lines up in every row; the version, action, and menu columns MUST be no wider than their longest content, with no wide gap before the `⋯` menu; a row MUST NOT say `Latest is {version}` or `up to date`
  - **FR:settings.catalyst.summary** (P2): The `Needs upgrade` row MUST show, right-aligned, `{n} on {version}` for each installed version (up to two versions, joined by ` · `) or `{n} on {min}-{max}` for three or more, then ` · Latest: {version}`; the `Up to date` row MUST show `{n} on {version}` for the latest version
  - **FR:settings.catalyst.group** (P2): Rows MUST sort by collection, in the order of the Collections list, then by friendly name, under a header with the collection icon and name
  - **FR:settings.catalyst.upgrade** (P2): Each out-of-date row with no upgrade branch or PR MUST offer an `Upgrade` button that confirms, shows progress, and then links the pull request
    - **FR:settings.catalyst.all** (P2): The Needs upgrade group MUST offer `Upgrade all…` when two or more repos are out of date and the host can run an upgrade
      - **FR:settings.catalyst.all.pick** (P2): `Upgrade all…` MUST open one confirm dialog that lists each out-of-date repo with a check box, all checked, and MUST start nothing until the owner confirms
      - **FR:settings.catalyst.all.run** (P2): Page MUST upgrade the picked repos one at a time through the same upgrade as one row, show the progress and the result of each on its row, and go on past a failure
      - **FR:settings.catalyst.all.retry** (P2): When an `Upgrade all…` run ends with failures, the page MUST replace the group action with one `Retry {n}` that upgrades only the failed repos again, and keep each failed row's own `Retry` and error
    - **FR:settings.catalyst.upgrade.state** (P1): An out-of-date row MUST show its upgrade state in its action column: with an open PR, a `PR #{n}` link that opens the PR inside Reactor, with a robot icon before the number when the PR has Autopilot; with a branch and no PR, an `Upgrade` button; and `Upgrade` when neither is there; `Upgrade all…` MUST leave out a repo with either
      - **FR:settings.catalyst.upgrade.branch** (P1): The `Upgrade` dialog of a repo with a branch and no PR MUST offer `Open PR` when the branch targets the latest release, and `Update branch` when it does not
      - **FR:settings.catalyst.upgrade.autopilot** (P2): The `⋯` menu of a row whose upgrade PR does not have Autopilot MUST offer `Enable Autopilot`, which adds the Autopilot label to that PR and marks the row; while it runs, the row MUST show a spinner in place of the Autopilot icon
      - **FR:settings.catalyst.upgrade.refresh** (P2): Each out-of-date row MUST have a `⋯` menu with `Refresh`, which reads that repo again and shows its new state
    - **FR:settings.catalyst.upgrade.off** (P1): When the host cannot run an upgrade, the `Upgrade` button MUST stay focusable but off, and say why in its tooltip and in one line at the top of the block
- **FR:settings.pr** (P1): An install or an upgrade by pull request MUST show its progress as one line of text that never wraps, over a full-width bar on its own line
  - **FR:settings.pr.error** (P1): A failure MUST say `Could not upgrade {repo}. {reason}` or `Could not install Catalyst in {repo}. {reason}` in one or two short sentences with the friendly repo name and no package manager reference, with `Retry`, and the raw tool output only behind a `Details` toggle
  - **FR:settings.pr.done** (P1): A successful upgrade MUST show the `PR #{n}` link on its row (`FR:settings.catalyst.upgrade.state`); a successful install MUST say `Opened an install PR for {repo}.` with the friendly repo name and the `View PR` link; a repo already up to date (`up-to-date`) MUST say `{repo} is up to date.` and no failure
  - **FR:settings.pr.branch** (P1): When the branch of an install is already on GitHub, Page MUST NOT stop at a dead end: with an open pull request it MUST link to it as `Already open` and use it as the result; with no pull request it MUST offer `Open PR from branch` and `Start over on a new branch`
  - **FR:settings.pr.compact** (P2): The result MUST show its lines, such as the pull request link and what the label sync did, as one compact block under the repo, with no blank space between the lines
  - **FR:settings.pr.open** (P1): A click on the pull request link MUST open it inside Reactor, in the pane beside the board, as a click on a board row does, and MUST NOT open the browser
    - **FR:settings.pr.open.plain** (P1): When the host answers `listed: false`, the link MUST open the PR address in the pane as a plain page, with no note that the PR left the list
  - **FR:settings.catalyst.dev** (P2): Page MUST read `X.Y.Z-dev` as in progress toward `X.Y.Z` and compare only the base version, so a `-dev` repo at or above the current version is up to date
  - **FR:settings.catalyst.align** (P3): The summary row and the repo rows MUST use the same padding and left edge as the rows of the other cards, and a repo name MUST show with spaces around each `/`
  - **FR:settings.catalyst.quiet** (P3): The card MUST say in one quiet line when every repo is up to date, and MUST NOT show an alert for an unknown version
  - **FR:settings.catalyst.reactor** (P2): Page MUST say in the card when a newer Reactor release exists, with its version, and that the app offers the download
- **FR:settings.toggle.shared** (P2): Page MUST draw every toggle with one of two shared components, Primary or Secondary, so all toggles look the same.
  - **FR:settings.toggle.primary** (P2): The Primary toggle MUST show the pressed segment with a brand fill, on-brand text, and a brand outline; the theme, layout, Run in, and the PR and Server tabs of the pane MUST use it.
  - **FR:settings.toggle.secondary** (P2): The Secondary toggle MUST show the pressed segment raised on a quiet track; the Monitoring filters and the feedback choices MUST use it.
- **FR:settings.appearance** (P2): Page MUST offer a Theme setting of `System`, `Light`, and `Dark` as a segmented control with a label and a tip each, where every segment keeps its own icon, and the selected segment has a filled brand background, on-brand text, and a brand outline, and the others are transparent and neutral; it sets the system theme of the window
  - **FR:settings.appearance.contrast** (P2): Page MUST fill the selected segment with a brand shade darker than the page in dark mode, with text at WCAG AA contrast (4.5:1) in light and dark
  - **FR:settings.appearance.web** (P2): Page MUST apply the Theme setting in a browser, where no shell sets the system theme, by the Genesis theme region, and keep the choice across visits
- **FR:settings.live** (P1): Page MUST apply each change to the board with no restart
  > - @req FR:reactor/queue-feed/edit.live
  - **FR:settings.live.toast** (P2): Page MUST state the effect of each change in a status line for 8 seconds, with Undo, and MUST NOT add it to the Notifications tray (`FR:notify`)
  - **FR:settings.live.undo** (P2): Page MUST restore the whole earlier policy when the owner picks Undo on that notice or in that line
- **FR:settings.about** (P2): Page MUST end with an About block that shows the Catalyst lockup, the version, the headline, and the copyright line, and no links
  - **FR:settings.about.logo** (P2): Page MUST draw the logo as one custom SVG with a single brand gradient that looks the same in light and dark
  - **FR:settings.about.ribbons** (P2): Page MUST draw the brand ribbons on one canvas behind the About text
    - **FR:settings.about.ribbons.code** (P2): Page MUST generate the ribbons in code, with no raster image
    - **FR:settings.about.ribbons.silk** (P2): Page MUST shade each ribbon as a translucent twisting surface that is brightest where it turns edge-on to the viewer
    - **FR:settings.about.ribbons.blend** (P2): Page MUST add the light of overlapping ribbons on the dark card, and multiply their color into the light card
  - **FR:settings.about.ribbons.span** (P2): Page MUST run each ribbon across the whole width of the card, from its left edge to its right edge, fading only at the two ends
  - **FR:settings.about.ribbons.count** (P2): Page MUST draw two ribbons, in one group along the bottom of the card, and none along the top
    - **FR:settings.about.ribbons.motion** (P3): Page MUST move the ribbons in a slow continuous flow, at no more than 30 frames a second
    - **FR:settings.about.ribbons.pause** (P2): Page MUST stop drawing while the About block is off screen or the tab is hidden
    - **FR:settings.about.ribbons.still** (P2): Page MUST show one still frame, with no motion, when the owner prefers reduced motion
    - **FR:settings.about.ribbons.none** (P3): Page MUST leave the card with no ribbons when the browser has no WebGL
  - **FR:settings.about.tone** (P2): Page MUST show the headline, the line, and the copyright in a semi-transparent text color, with the app name at full strength, and keep the gap between `Reactor` and the headline, and between the line and the copyright, small and equal to one step
  - **FR:settings.about.oneline** (P2): Page MUST keep the line on one line at the card width, with no word left alone on a second line
  - **FR:settings.about.version** (P2): Page MUST show the app version in monospace to the right of `Reactor`, on the same baseline
  - **FR:settings.about.scale** (P2): Page MUST fill the content width with a card as tall as its content plus even padding, and size its type, logo, spacing, and ribbons in container-relative units so it matches the mockup at any width
  - **FR:settings.about.align** (P2): Page MUST left-align all About text on one shared left edge: the lockup text, headline, line, and copyright all start at the left edge of the `CATALYST` and `Reactor` text, right of the logo; no About text is centered or right-aligned
  - **FR:settings.about.themed** (P3): Page MUST follow the theme: the dark navy card of the brand mockup in dark mode, and a light navy-tinted surface in light mode with the same gradient border and ribbons, and text, logo, and ribbons tuned to read on it
- **FR:settings.busy** (P2): Page MUST disable Refresh, Run, the pane toggle, and the rail except its Settings button while Settings shows, and keep the search box, which filters Settings
- **FR:settings.gear** (P2): Page MUST leave Settings to the board as it was when the owner picks the Settings button while Settings shows, and mark the button as pressed while Settings shows
- **FR:feedback** (P2): Page MUST offer a Feedback button in the bottom controls of the rail, after Notifications and Sweep and before Settings, that opens a form to report a problem or ask for a feature
  - **FR:feedback.form** (P2): The form MUST ask for the product (`Catalyst` or `Reactor`), the type (`Bug` or `Feature request`), a title, and a description: steps, expected, and actual for a bug; the problem and the proposal for a feature request; and MUST offer the app version and the operating system as one box, checked, with no other personal data
  - **FR:feedback.send** (P2): Submit MUST ask the owner to confirm the issue in `Xerilium/catalyst` before it creates it through the host, then MUST show the created issue as a link that opens in the pane, or the reason it failed with the form kept
  - **FR:feedback.issue** (P2): The issue title MUST follow the repo's commit-style titles: `fix` for a bug and `feat` for a feature request, with the scope `reactor` for Reactor and none for Catalyst, then the title as typed; the body MUST be the owner's own words with no AI prefix, and the page MUST add no label
- **FR:settings.first** (P2): Page MUST offer one `Add repos` button when the policy names no owner
- **FR:settings.keys** (P3): `Esc` MUST close the icon picker and the add panel, and close Settings when neither is open

### FR:notify: See what the page did, in one tray

Project Maintainer needs every notice in one place so that a notice they missed stays there until they read it.

- **FR:notify** (P2): Page MUST keep the notices of the session in a Notifications tray: a bell with the unread count, in the rail above the capacity gauge
  - **FR:notify.active** (P2): The bell MUST look like an active control in every view, as Settings and Auto-sweep do: the normal text color, hover, focus, and pressed states, the count, and the error color while blocked; it MUST NOT be dimmed or carry a disabled state, also with an empty tray and off the board
  - **FR:nav.overflow** (P1): When the window is too short for the nav, the bottom system items (Notifications, Sweep, Chat, Feedback, Settings) MUST stay fixed and fully visible, and only the region of the collections and the milestones MUST scroll, with a thin scrollbar; the nav MUST NOT scroll as a whole
  - **FR:nav.overflow.tight** (P2): While the room left for milestones (the region less the collections) holds fewer than 3 rows, the nav MUST hide the Pinned row and the Latest row, and MUST show them again when 3 milestone rows still fit
  - **FR:nav.tools.top** (P2): While the nav shows, the nav MUST hold them, collapsed or expanded, and only while the nav is hidden the top bar MUST hold Notifications, the Sweep control, and a More menu with Feedback and Settings, each with an icon; the expanded nav MUST hold them as tiles.
  - **FR:notify.place** (P2): The tray MUST work in each rail state: a tile in the expanded and the collapsed rail, and a top bar button when the rail is hidden or absent
  - **FR:notify.list** (P2): The tray MUST open a list of the notices, newest first, each with an icon for its kind, its text, its time, and a Dismiss button, with `Mark all read` and `Clear all`
    - **FR:notify.list.place** (P2): The list MUST open above a rail bell and below a top bar bell, aligned to the edge of the bell, and stay inside the window
  - **FR:notify.blocked** (P1): While the host reports that Auto-sweep is blocked, the bell MUST show in the error color, and the list MUST show the reason and the action of its notice first, with no other hard-coded action
  - **FR:notify.page** (P1): A status or error of the page (a failed refresh, a result of a refresh) MUST show as a notice, deduplicated by its cause, with an action when one helps, and MUST NOT show as text in a command bar, which holds commands only
  - **FR:notify.pr.replace** (P1): Every notice about a PR MUST come through one builder that words it `{alias} #{n}: {Sentence}` with the action by its label (never a raw id), and the progress notices of one PR MUST share the key `pr:{repo}#{n}` so a later state replaces the row in place; a failed, held, or not-started notice MUST keep its own key, so a later state never hides it until the owner dismisses or retries it. A bell row MUST be one line with at most one action (Retry, Start anyway, or Open) and a Details link that opens the PR chat at that row, MUST show only the reason the host recorded (`No reason given. Try again.` when it has none), and MUST NOT carry an expander.
    - **FR:notify.pr.replace.settle** (P1): A progress notice of an action, or of a burst, MUST go when its action fails, does not start, or ends, also inside Focus
  - **FR:notify.host** (P1): Page MUST put each notice of the host (`FR:reactor/sweep-driver/$notice`) in the tray once, with its fix after its text and its action as a button, and remove it when the host drops it; a host notice the owner dismissed MUST stay dismissed while the host keeps it
    > - @req FR:reactor/sweep-driver/$notice
    - **FR:notify.host.collection** (P2): The tray MUST show one entry for each collection the host reports as changed, and MUST update that entry in place, not add another, as the host changes its words; the entry leaves when the host drops it
  - **FR:notify.resolved** (P1): Page MUST show a host notice that the host resolves (`FR:reactor/sweep-driver/block.resolve`) as resolved in its place: muted, with a check icon and the outcome after its text, with no action button, read, and counted neither in the unread count nor in the blocked mark
    - **FR:notify.resolved.keep** (P2): Page MUST keep a resolved notice only while the list is open, and MUST clear it when the list closes; with the list shut, a resolved notice MUST clear at once (`FR:notify.resolved.clear`)
    - **FR:notify.resolved.clear** (P1): A notice whose cause is gone (sign-in back, rate limit reset, PR merged) MUST clear itself from the tray; the list MUST NOT keep it after it closes.
  - **FR:notify.action** (P1): A notice action MUST open the setup prompt of its notice (`FR:prompt`), open the page step it names, or post to its host route, and MUST say a failure as an error notice
  - **FR:notify.scope** (P1): A notice link that names a count MUST open a temporary view of exactly the counted items, past the saved rail picks, search, collapsed groups, pins, and walkthrough
    - **FR:notify.scope.count** (P1): The count of the notice and the items of the view MUST come from one selector; a count of none MUST drop the notice
    - **FR:notify.scope.kept** (P1): The view MUST NOT write any saved view state
    - **FR:notify.scope.back** (P1): The view MUST show a chip that names its scope, such as `34 decisions · all repos`; the chip and `Esc` MUST return to the previous view as it was
  - **FR:notify.toast** (P2): Page MUST show each new notice next to the tray for 5 seconds, then keep it in the tray as unread until the owner opens the list or clears it
  - **FR:notify.icon** (P2): The bell MUST show the filled bell icon in the error color while Auto-sweep is blocked or an error notice is unread, and the outline bell otherwise
  - **FR:notify.group** (P2): The list MUST show 2 or more notices of the same error as one row with their count and the newest time, and MUST open to each notice
  - **FR:notify.burst** (P1): An action the owner takes inside Focus MUST raise no notice and no toast on success, because the step, the Undo line, and the count already show it, and a failure MUST still raise a notice, which the list groups by cause with its details. Outside Focus, notices of one kind of action within 10 seconds of each other MUST become one notice with the count, such as `Autopilot requested on 12 PRs.`
  - **FR:notify.group.action** (P1): Notices that ask for the same action with the same cause (same action label and path, same kind, and the same words apart from the PR) MUST show as one group row with the count, and one click on its action MUST fix them all.
    - **FR:notify.group.host** (P1): Tray MUST group notices by the `group` key of the host when a notice has one, and by its words (the PR number left out) only when it has none; the group title MUST be `groupTitle` when present, else the parse of the words; the threshold (2 or more) and the kind rule (a warning or an error) stay; a resolved notice keeps its group
    - **FR:notify.group.toast** (P2): Page MUST show one toast for a group when it forms, with the words of the group, and no toast for each later notice of it
  - **FR:notify.details** (P2): Details of a notice MUST open a full-height flyout that shows its repo, PR, time, status, error, output, and action, with an Open full log button
  - **FR:notify.details.one** (P2): Details MUST offer one way to open the run log, MUST NOT show an Output that only repeats the message, and MUST fold an Output that adds lines under a closed Details disclosure
  - **FR:notify.details.fit** (P2): Details MUST take clicks on its header controls under the title bar, and MUST wrap long text and code inside the flyout
    - **FR:notify.details.group** (P2): Details of a group MUST list each PR of it with its error
    - **FR:notify.details.flyout** (P2): A notice that carries `details` MUST show a Details link that opens a flyout with the plain explanation, the exact refused step with a Copy button, the cause, what Reactor tried, a run log button, and the choice buttons; a notice with no `details` MUST show no Details link
  - ~~**FR:notify.emoji**~~: [deprecated: FR:notify.tone] A notice whose text starts with an emoji MUST show no icon, so the row never shows two marks
  - **FR:notify.group.title** (P2): Host groups of one title MUST be one group in the tray, whichever repo holds the PRs
  - **FR:notify.pr.prefix** (P1): Every notice about a PR MUST start with `{repo} {pr}: `, a group MUST list its PRs or say `{n} PRs`, and a notice with no PR MUST have no prefix; the text of a notice MUST hold no emoji, because its icon carries the tone
  - **FR:notify.pr.short** (P1): The text of a notice after its prefix MUST be at most 12 words and 2 sentences, and MUST NOT hold a path, command, URL, or id; the rest goes in `details` and the run log, and a test MUST hold every template to this
  - **FR:notify.tone** (P1): A notice MUST be a warning or an error only when the owner must act; else it MUST be info (a neutral icon) or success, and a test MUST hold every notice of the host to this
  - **FR:notify.cta** (P1): A notice MUST offer an action, or be purely informative and leave when its cause clears or after a time; it MAY offer a second, quiet action
  - **FR:notify.once** (P1): The tray MUST hold one notice for each kind of event, and that notice MUST update in place with a count, not repeat for each item
  - **FR:pane.toolbar.fit** (P2): The crumb pill of the pane toolbar MUST shrink and ellipsize before the right icon group, and MUST NOT overlap it
  - **FR:notify.toast.place** (P2): The toast MUST open on the bell: above a rail bell and below a top bar bell, with its start edge at the start edge of the bell and its arrow at the icon of the bell, inside the window, and never over the pane
  - **FR:notify.toast.layout** (P2): A toast MUST show the text first and its action under it as a filled button; its close icon (named `Close`) sits at the top end and only closes the toast, and the notice stays in the tray.
  - **FR:notify.status** (P1): A bare status (the AI test started, work started) MUST NOT be a notice; History and Monitoring hold it.
  - **FR:notify.dismiss** (P1): The tray MUST delete a notice, and a group, with a trash icon named `Dismiss` or `Dismiss all`; no other control deletes, and the toast close icon never deletes.
  - **FR:notify.list.order** (P1): The list MUST order its rows by severity, errors, then warnings, then the rest, and the newest first inside a level.
  - **FR:notify.persistent** (P1): A host notice that stands for a state (`persistent`, or the id of a sign-in, hold, check, rate limit, pause, or stall) MUST show once in the tray and in the Sweep status, and MUST NOT show a toast.
  - **FR:notify.copy** (P1): The tray MUST NOT show blame boilerplate (`This is a fault of Reactor`) or a raw command with a heredoc (`<<`) from a host notice, and a notice MUST wrap its words inside its container.
  - **FR:notify.toast.flyout** (P2): Opening the Sweep flyout MUST close an open toast; a toast that arrives while the flyout is open still shows.
  - **FR:notify.error** (P2): An error notice MUST stay next to the tray until the owner dismisses it or opens the list
  - **FR:notify.keys** (P2): The tray MUST open on a click, `Enter`, or `Space`, take the focus, close on `Esc`, and give the focus back
  - **FR:notify.session** (P3): Page MUST keep the notices for the session only, and forget them when the window closes

### FR:prompt: Choose where held cloud work runs

Project Maintainer needs one plain choice when cloud work waits for setup, so that they set it up or run it locally in one step.

- **FR:prompt.dialog** (P1): Page MUST show a setup prompt (`FR:reactor/sweep-driver/$prompt`) as a compact dialog in the board region with `Set up now`, a `Run locally` menu, and `Not now`
  - **FR:prompt.setup** (P1): `Set up now` MUST post the choice and open `Set up cloud` for the repo (`FR:reactor/sweep-driver/cloud.setup.prompt`)
  - **FR:prompt.place** (P1): A `Run locally` choice MUST post the choice, close the dialog, and say the effect as a notice
- **FR:prompt.open** (P1): Page MUST open the dialog from the action of its notice, and once when a prompt holds a PR whose AI action the owner just asked for on the board

- **FR:names.label** (P2): Page MUST name a repo in the setup prompt, its notices, and the Catalyst repos rows by its friendly name in `queue.names` when one is set, else `owner / repo`

### FR:look: See the board in the Genesis look

Project Maintainer needs the page to look like every Genesis app so that it follows their theme and reads the same in light and dark.

- **FR:guide** (P2): Page MUST offer a groups guide in a flyout (`FR:look.flyout`) that lists every group in board order, each parent as a heading with its board icon over its sub-groups, and each group with its title and its one-line description
  - **FR:guide.source** (P2): Page MUST take each title and description from one string for each group id of the group tree, so the guide, the balloons, and the board cannot differ
  - **FR:guide.target** (P3): A guide opened from one group MUST scroll to that group and mark it
  - **FR:guide.keys** (P2): The guide MUST open on a click or `Enter`, take the focus, close on `Esc` or its close button, and give the focus back; `Esc` in its search box MUST clear the text first, then close the guide
  - **FR:guide.find** (P3): The guide MUST filter its groups by title and description as the owner types in its search box, and say so when no group matches
  - **FR:guide.you** (P3): The guide MUST mark each group where the owner acts next with a `You act` tag in the brand color that the board uses for those counts
  - **FR:guide.count** (P3): The guide MUST show, for each group, the number of PRs the board shows in it now
- **FR:look.region** (P1): Page MUST render inside a Genesis theme region
- **FR:look.icons** (P2): A row MUST draw named Fluent icons, never emoji, for an action, a note, and an agent
  - **FR:look.region.theme** (P1): Page MUST follow the `ui.theme` setting, with `auto` as the default
- **FR:look.values** (P1): Page MUST take every color, font, space, radius, and motion value from the Genesis `--gen-` values
  - **FR:error.flyout** (P1): Every flyout that shows an error MUST be built from one shared component, so none can leave out `Report bug`: the failed run, the failed History step, the AI check error, and a notice's details
  - **FR:error.report** (P1): `Report bug` MUST open the feedback form for a Catalyst bug with the title and the error filled in; the owner MUST be able to edit every field before sending, and the issue goes through the same confirm step as any other
  - **FR:error.report.anon** (P1): The page MUST ask the host to anonymize the error text before the form shows it, and then run its own pass; the text MUST lose home folders, email addresses, tokens and long keys, GitHub links, and `owner/repo#n` names before the form shows it
  - **FR:link.external** (P1): Every link in the page, flyouts and notices included, MUST open inside Reactor on a plain click and in the default browser on a Shift-, Ctrl-, or Cmd-click or a middle click, through one shared helper
  - **FR:look.nowrap** (P1): A button, menu item, or link MUST NOT wrap its text anywhere; the layout makes room, and a row of dialog buttons wraps by whole buttons
  - **FR:look.values.none** (P1): Page MUST NOT declare a color or font family of its own; the shell sets the families through Genesis values; the About card is the one exception, with its own brand gradients in `about.css`
  - **FR:look.values.known** (P2): Page MUST use only `--gen-` names that Genesis declares
- **FR:look.controls** (P1): Page MUST build its buttons, links, and banners from Fluent UI components
  - **FR:look.controls.info** (P2): Every info icon MUST show its words on hover and on keyboard focus, and on a click or tap too, and `Esc` MUST close them; no info icon MAY need a click to show its words
    - **FR:look.controls.info.inline** (P2): Every info icon MUST sit on the same line as the last word of its label, centered on the text
    - **FR:look.controls.info.layer** (P1): Every info balloon MUST show over all other content, on the top layer of the page, and no card, flyout, or scroll area MAY clip it
    - **FR:look.controls.info.more** (P2): A `Learn more` link in a balloon MUST follow the words on the same line, at the end of the sentence, and `Tab` from the icon MUST reach it
- **FR:look.flyout** (P2): Every flyout MUST open full height from the end edge of the board region, beside the PR pane, over a scrim that dims that region only
  - **FR:look.flyout.keys** (P2): A flyout MUST take the focus, keep `Tab` inside it, close on `Esc` even before it has the focus, its Close button, or a click outside, and give the focus back unless the focus moved on
- **FR:look.words** (P2): Page MUST read every word from the active Genesis i18n catalog, with English as the base
  - **FR:look.words.plural** (P1): Every counted phrase MUST agree with its count, so one reads as singular
- **FR:look.icon** (P2): Page MUST draw every collection and repo icon in the navigation, flyout, rows, and Settings through one component, as the owner chose it: the emoji, else the Fluent icon of that name, else a plain circle, with an emoji drawn in color
  - **FR:look.icon.names** (P2): Page MUST give every icon-only button an accessible name and a tooltip with the same verb
  - **FR:look.scrim** (P2): Page MUST draw every scrim from the Genesis shadow color at 32% in light and 50% in dark, never from the text color
  - **FR:look.target.min** (P2): Page MUST give every control a hit area of 24px by 24px at least, including Undo, the server Stop, and the row close
  - **FR:look.link** (P2): Page MUST draw text in the brand color with one token, brand 60 in light and brand 70 in dark
  - **FR:state.error.screen** (P2): Page MUST show the board error as a screen with its own style, not as the inline field error
  - **FR:setup.wizard.progress** (P2): Wizard MUST show its progress once, in the stepper, and say the step count to screen readers only
- **FR:look.palette** (P2): Page MUST map each board role to a Genesis `--gen-` value, in light and dark
  - Roles: page, surface, line, accent, chip, ask, recommend, warning
  - **FR:look.palette.gap** (P3): Page MUST NOT declare a color for a role Genesis lacks; the gap goes to Genesis feedback
- **FR:look.fill** (P2): Page MUST fill the width of the window, with no centered column and no page-wide maximum width
- **FR:look.type** (P2): Page MUST set the type scale from Genesis type values:
  - Body 14px
  - Extras and tags 12px
  - Details labels 11px
  - Group title 15px, bold
  - **FR:look.type.min** (P2): Page MUST NOT set text under 12px, or uppercase labels under 11px
- **FR:look.rows** (P3): Row MUST be at least 32px tall, with 6px and 4px padding, an 8px gap, and baseline alignment
  - **FR:look.rows.narrow** (P3): Row MUST move the feature and extras to a second line when the board column is under 720px wide
  - **FR:look.rows.fit** (P1): No item of a row MUST overlap another or be cut at any width; the extras MUST stay on one line, where an item that does not fit MUST drop whole, in this order from first to drop: age chips and origin, then the person and the other tags, then the reason the row is next and its approval, and never a stall, a park, a question, or a failure before them; only an item that is alone or is a free text note MUST truncate with an ellipsis; the title MUST keep at least half of its line, and a column under 560px MUST put the milestone and lines on their own line
- **FR:look.chevron** (P3): Chevron MUST turn 90° when open, and be a 24px target
  - **FR:look.chevron.place** (P2): Row chevron MUST sit in the first column of its row, and the rows of a group MUST sit one step right of the group chevron, so the row chevron lines up under the group title and rows read as children of the group
  - **FR:look.rows.select** (P2): Row of the PR in the pane MUST show an inset rounded fill of the accent, not a bar, and a draft row MUST show secondary text and a Draft tag, not reduced opacity
- **FR:look.names** (P2): Page MUST give each emoji cell an accessible name and a tooltip
  - Names: the repo name, the type name, and `Owner session: {title}`
  - **FR:look.names.chevron** (P2): Chevron MUST set `aria-expanded`, `aria-controls`, and the tooltip `Details`
- **FR:look.contrast** (P2): Page MUST show every text at a contrast of at least 4.5 to 1 Text on the brand color MUST use `--rx-on-brand` (white in light mode, the dark surface in dark mode). A test computes the pairs of text and background tokens in both modes.
- **FR:look.native** (P2): Page MUST look like a desktop app, not a web page
  - **FR:look.native.scroll** (P3): Page MUST use thin overlay scrollbars in the board, Settings, and menus
  - **FR:look.native.focus** (P2): Page MUST show a 2px accent focus ring on every focusable control
  - **FR:look.native.links** (P3): Page MUST NOT style chrome controls as underlined links
- **FR:look.motion** (P3): Page MUST use the Genesis motion values for expand, chevron, toggle, toast, and dialog changes
  - **FR:look.group.shared** (P1): Page MUST draw every group and sub-group header through the one `GroupSection` component, and MUST fail a test on a header built by hand, as set in `.xe/standards/design.md`
  - **FR:look.callout.shared** (P1): Page MUST draw every colored state block through the one `Callout` component, with a tone of info, warn, critical, or success, each in one color
    - **FR:look.callout.cta** (P1): A `Callout` MUST draw its action as a button in the tone of the callout (dark amber for warn, dark red for critical, neutral accent for info, dark green for success), at a text contrast of at least 4.5 to 1 in the dark and the light theme, with a visible focus ring, and the tokens of those colors MUST live in the shared `Callout` alone
    - **FR:look.callout.cta.target** (P1): An action of a `Callout` MUST NOT target where the owner already is: it MUST hide when the owner is at the target, and else MUST switch to the target and highlight it for 2 seconds
  - **FR:look.motion.collapse** (P3): Page MUST fade a group's rows out when the group closes, then remove them
  - **FR:look.motion.reduced** (P2): Page MUST turn every transition and animation off under `prefers-reduced-motion: reduce`
- **FR:look.states** (P3): Page MUST show a skeleton of three groups while it loads
  - **FR:look.states.empty** (P3): Page MUST show `Nothing waits on you.` with a Refresh button for an empty queue
  - **FR:look.states.error** (P3): Page MUST offer Retry and Open Settings in the error state A failure MUST read as a plain sentence from one function (`errorText`): the message of the host as it is, a lost connection as `Reactor did not answer. Check that it is running, then try again.`, never a raw `Failed to fetch` or an object.
- **FR:look.titlebar.title** (P2): Top bar MUST show the scope in force as its title, such as `Needs me`, and under it `n of N open`, with no eyebrow and no count row on the board
- ~~**FR:look.titlebar.height**~~: [deprecated: FR:look.header.height] Top bar was 52px tall on macOS and 48px tall on Windows
- **FR:look.titlebar.collapsed** (P1): On macOS in a window that is not full screen, with the nav collapsed, the nav toggle MUST start 80px from the left edge, after the traffic lights, centered in the bar; the expanded nav, full screen, Windows, and the web keep their positions.
- **FR:look.titlebar.windows** (P2): Top bar MUST end clear of the Windows window controls, and show no second title strip, with the traffic lights centered in it
- **FR:row.labels** (P2): Page MUST show each label of a PR as a GitHub pill in its own color, in its details and in Focus, and MUST NOT show labels in a list row
  - **FR:row.labels.dark** (P2): In the dark theme, a label pill MUST show a tint of its color with lightened text and border
- **FR:row.ack** (P2): A row whose detail has an `ack` MUST show its text and age as a quiet line under the row, for any PR.
  - **FR:row.ack.dismiss** (P2): The ack line MUST offer a dismiss button that asks the host to drop the ack and hides the line at once.
- **FR:look.split** (P1): The menu of every split button MUST list the primary command as its first item
- **FR:look.header.panels** (P1): Page MUST draw the nav, the PR list, and the browser as full-height panels, each with its own header, and no band across the window.
  - **FR:look.header.nav** (P1): The nav header MUST hold the nav toggle, beside the traffic lights while they show; while the nav is collapsed, hidden, or absent, the toggle MUST sit at the start of the list header.
  - **FR:look.header.list** (P1): The list header MUST sit above the list and show the view title, such as `Allyte` or `Needs me`, with the count and the updated time to its right, then Refresh.
    - **FR:look.header.list.meta** (P2): The count and the updated time MUST be smaller and muted.
    - **FR:look.header.list.age** (P2): The updated time MUST show in the title row of the list pane, right-aligned, muted, small, and centered with the title, with no strip of its own below the command bar, and MUST turn yellow only when the queue is more than 10 minutes old.
      - **FR:look.header.list.age.narrow** (P2): Below 480 px the updated time MUST hide unless it is stale, and the count after the title MUST shorten with an ellipsis, so no two header texts overlap
  - **FR:look.header.search** (P1): The list header MUST hold a command bar under the title, with `Refresh` at its start and a small search box at its end.
    - **FR:look.header.commandbar** (P2): The search box MUST be about 180px wide and grow to fit about 50 characters while it has focus; the command bar MUST hold `Refresh` (icon and label) as a split button.
    - ~~**FR:look.header.refresh.all**~~: [deprecated: FR:look.header.refresh.every] The split menu MUST offer `Refresh all`, which runs the sweep now, the same as Run now in the Sweep flyout.
    - **FR:look.header.refresh.menu** (P1): The split menu MUST list `Refresh`, `Refresh all`, and `Start sweep`
    - **FR:look.header.refresh.every** (P1): The split menu MUST offer `Refresh all`, which reads every PR again, whatever the view shows, and MUST NOT start a sweep or a run
  - **FR:open.groups.pending.subs** (P1): The Queued for AI group MUST hold its subgroups by `detail.queued.sub`, each a collapsible subgroup with a one-line info balloon, hidden while empty
  - **FR:open.rows.queued.tags** (P1): A row of Queued for AI MUST show who started it and its Autopilot approval, and a row of Reviews or Updates MUST show its place in the order as `#N`
  - **FR:open.groups.pending.wip** (P2): A row of the WIP label group MUST show its `detail.wipNote` (`WIP label, no Reactor run`) when the host sends it.
  - **FR:state.queue.follow** (P1): The page MUST read the queue again when `view.queue.at` of the driver changes, so the Queued for AI group follows the driver and not the board read.
  - **FR:look.header.filters** (P2): While the nav is hidden, the command bar MUST hold a `Filters` command with a chevron before `Refresh`, which shows the nav.
  - **FR:open.groups.wip.age** (P1): Each WIP row MUST show the age of its WIP label as `WIP {age}` and flag it when the label is over 24 hours old
  - **FR:open.groups.wip.format** (P1): `Your work in progress` MUST render as any other top-level group, through the same component, with the same header, count, chevron, rows, and border, and an emoji in its title (`🚧 Your work in progress`).
  - **FR:act.pin** (P1): The top command set MUST be Refresh, the main AI action, Comment, and Pin last, and Pin MUST move the row to or from `Pinned` at once
  - **FR:act.pin.filters** (P1): A pinned row MUST ignore the nav filters (collection, repo, milestone, and Needs me) in the Pinned view and MUST show a small chip when `detail.pinnedHidden` says the PR is hidden, snoozed, or in a repo not included.
  - **FR:open.groups.waiting.review** (P2): `Needs review` (was `Waiting for review`; Waiting on others, between Approved and Waiting for the author) MUST hold an Autopilot PR that waits on a reviewer, with the reviewer from `detail.waitingReview` on the row; its title MUST differ from the parent `Needs review`.
  - **FR:open.groups.pending.counts** (P1): The count of Queued for AI MUST read the same totals as the nav count, with no recount of its own
  - **FR:open.groups.pending.counts.filtered** (P1): Page MUST count Queued for AI and its sub-groups from the rows in view while a repo, milestone, or search filter is on, so a count never exceeds the rows listed
  - **FR:open.groups.pinned** (P1): `📌 Pinned` MUST be the first top-level group, above Needs review, with the title, count, and guide text of other top-level groups, and MUST show only while the Pinned nav item is selected; the board shows no empty Pinned header.
  - **FR:act.ready** (P2): The action menu list MUST offer `Take out of draft` (never the command row) only on the owner's draft PR, and a click MUST send `{kind: 'ready'}` and show the host message. The Autopilot item of a draft PR MUST say in its tooltip that it also takes the PR out of draft.
  - **FR:act.autopilot.once** (P1): Every surface (the row command bar and menu, the pane toolbar menu, the Focus card primary and alternatives, the Approve + Autopilot option) MUST offer Autopilot for every PR of the owner that lacks the label, in any group and paused or not, and never for a PR of someone else, through one rule (the groups under Needs Autopilot hold PRs without the label); a draft PR without the label keeps Autopilot as its primary
  - **FR:act.milestone** (P2): The row menu and the PR toolbar menu MUST offer a `Milestone` submenu: the open milestones with the current one checked, then `New milestone…`, then `Remove milestone` last while one is set, with no suggested choice
    - **FR:act.milestone.new** (P2): `New milestone…` MUST ask for a title and an optional due date
    - **FR:act.milestone.optimistic** (P2): The row MUST show the new milestone at once, and MUST show the old one again with a plain error when the host fails
  - **FR:act.blocks** (P2): The row menu and the PR toolbar menu MUST offer `Blocked by…` first and `Blocks…` second: one multi-select with search of the other open PRs of the repo, with the current ones checked
    - `Blocked by…` picks what this PR waits on; `Blocks…` picks what waits on this PR
    - **FR:act.blocks.all** (P2): The dialog MUST offer `All in this milestone` and `All in this repo`
    - **FR:act.blocks.locked** (P1): The dialog MUST NOT let the owner pick a choice that makes a cycle or change a wait it cannot remove, and MUST say why
    - **FR:act.blocks.save** (P2): The dialog MUST send only the changes, and MUST send nothing on Cancel
  - **FR:act.assign** (P1): The action menu list MUST end with the items `Assign…` and then `Snooze` last, both at the top level (no `More` submenu); `Assign…` opens the picker of `FR:act.handoff`; the kinds `assign-me`, `hand-off`, and `assign-back` are sent by the picker, not listed; an assignee asks for attention and does not own the PR.
  - ~~**FR:act.select.more**~~: [deprecated: FR:act.assign] The list MUST hold at most 5 items, with `Assign…` and `Snooze` in a last `More` item
  - **FR:act.handoff** (P1): The picker MUST list `Me` and the collaborators of the repo, mark whose turn it is, and send the hand-off on `Assign`
  - **FR:open.rows.turn** (P1): A row MUST show the tag `With {login}` when `detail.assignee` is set (that person is assigned or was handed the PR), and `Adopted (bot)` when `detail.adopted` is `bot`.
  - **FR:settings.adoptbots** (P2): Settings > Sweep > Options MUST offer the switch `Drive bot PRs (Dependabot, Renovate)` for `queue.adoptBots`, off when unset, with the info `Reactor treats bot PRs in your repos as yours so they do not wait forever.`
  - **FR:act.draft** (P1): A row with `detail.draftReview` MUST show the reason `You have a draft review`; when the host answers an AI action with `confirm: 'draft-review'`, Page MUST show a confirm dialog with the host message and, on confirm, send the same call with `confirm: true`, and on decline send nothing more and show no error.
  - **FR:groups.names.unique** (P1): Every group and subgroup MUST have its own name: `Your work in progress`, `WIP` (Waiting on others), `Approved by others` (Needs Autopilot), `Approved` (Waiting on others), and the top-level `Queued for AI`.
  - **FR:look.header.nav.center** (P2): The nav toggle MUST sit at the same height, centered in the 48px header, whether the nav shows or is hidden.
  - **FR:look.header.toggle** (P2): The pane toggle MUST be at the end of the pane's top bar while the pane is open, and at the far end of the list header while it is closed; the nav's right line MUST NOT show in the header while the nav is collapsed; the search box MUST fill the command bar height with no corner radius.
  - **FR:look.header.line** (P2): One horizontal line MUST run across the top bar over the nav, the list, and the browser; the nav toggle MUST stay clickable in the native window; Settings and Monitoring MUST hide Refresh and the browser toggle and keep the nav.
  - **FR:look.header.tools** (P2): The end of the list header MUST hold Notifications, the Sweep control, and the More menu while the nav is not expanded, then the browser toggle.
  - **FR:look.header.height** (P2): The nav, list, and browser header rows MUST share one height of 48px on every platform, so every icon, title, and the macOS traffic lights share one vertical center line, and the row MUST be a drag region whose controls are not.
  - **FR:look.header.icons** (P2): Header buttons MUST be 32px hit targets with 8px between them and native 24px glyphs, about half the header height, never a scaled glyph, including the browser header (back, forward, external, More); the glyphs MUST be in the primary text color, and the PR and Server toggle of the browser header MUST be 32px tall.
  - **FR:settings.dialog.nowrap** (P2): Dialog buttons and the commands in a dialog MUST NOT wrap.
  - **FR:settings.hint.none** (P3): Settings MUST NOT show a line that says changes save at once; it shows only `Saved` after a save.
  - **FR:look.header.focus** (P2): A header control MUST show its focus ring only for keyboard focus, never after a click.
  - **FR:look.header.nocommand** (P3): The headers MUST NOT hold a command bar.

## Data Model

- **FR:$queue-host** (P1): **`QueueHost`** — What a shell gives the page.
  - `queue` (function) — Returns the queue (@req FR:reactor/queue/$queue-list)
  - `subscribe` (function) — Takes a callback, returns an unsubscribe function
  - `act` (function) — Takes an action (`refresh`) and resolves when done
  - `open` (function) — Takes a url and `how` (`pane` or `external`), and shows it there (@req FR:read.@host)
  - `pane` (object, optional) — The attached pane: `state` (address, title, history flags, loading, notice), `subscribe`, `back`, `forward`, `reload`, `stop`, `close`, `bounds` (sets the pane area), and `hide`
  - `banners` (function, optional) — Returns the banners (@req FR:reactor/queue-feed/$banner)
  - `milestones`, `setMilestone` (functions, optional) — Read the open milestones of a repo, and set the milestone of one PR (@req FR:reactor/actions/milestone.@http)
  - `blockChoices`, `setBlocks` (functions, optional) — Read and save which PRs wait on one PR (@req FR:reactor/actions/blocks.@http)
  - `actions` (function, optional) — Returns the saved actions (@req FR:reactor/queue/$pr-action) and comments (@req FR:reactor/queue/$pr-comment)
  - `setAction` (function, optional) — Saves or clears the action of one PR
  - `setComment` (function, optional) — Saves or clears the comment of one PR
  - `state` (function, optional) — Reads and saves the page state of `FR:keep.save`
  - `policy` (function, optional) — Reads and saves the repo rules of `FR:settings.repos` (@req FR:reactor/queue-feed/edit.@http)
  - `searchRepos` (function, optional) — Takes a text and returns matching `owner/repo` names
  - `status` (function, optional) — Returns the read step and the own-repos flag (@req FR:reactor/queue-feed/fresh.@http.status)

## Architecture Constraints

None

## External Dependencies

- `@xerilium/genesis-ui` — values, themes, and the theme region, through the adapter file
- `@xerilium/genesis-core` — config, errors, and i18n, through the adapter file
- `@fluentui/react-components` — buttons, links, and banners
