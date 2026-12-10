---
id: reactor/board-page
title: Reactor Board Page
description: Host-agnostic page that shows every PR in attention groups, with filters, row details, and one action per row.
dependencies:
  - reactor/actions
  - reactor/queue
  - reactor/queue-feed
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
- **FR:open.count** (P1): Page MUST show the count of rows as the one number, in the title
  - **FR:open.count.title** (P2): Page MUST put the same number in the document title, `Reactor (n)`
- **FR:open.groups** (P1): Page MUST show one section per non-empty group, in group order, with its title and count only
  > - @req FR:reactor/queue/groups.first
  - **FR:open.groups.snoozed** (P2): Page MUST leave snoozed PRs out of every group and show their count in the subtitle
- **FR:open.rows** (P1): Page MUST show one row per PR in the order of its group
  > - @req FR:reactor/queue/list.order
  - **FR:open.rows.fields** (P1): Row MUST show these, in order:
    - Owner agent link
    - Repo emoji
    - PR number link
    - Type emoji (feature 💎, fix 🛠️, song 🎵, album 💿, AI 📋)
    - Feature and subject
    - Group extras
    - Action select
    - Details chevron
  - **FR:open.rows.link** (P1): Page MUST make the PR number a link to the PR
  - **FR:open.rows.agent** (P3): Page MUST make the owner agent a link to its session, empty when none
  - **FR:open.rows.emoji** (P3): Page MUST show the repo emoji the row carries, else a fixed emoji from the repo name
  - **FR:open.rows.cap** (P2): Row MUST cut the feature and subject to fit and show the full text on hover
  - **FR:open.rows.extras** (P2): Row MUST show the extras of its group:
    - Lines changed, or `.xe/` lines in the Autopilot approval groups
    - A server link in Needs live test
    - Time since update in the Autopilot sweep and review groups
    - The ETA in Needs review and in Pending AI action
    - A dash in Needs live test when no server runs
    - `.xe ?` when the `.xe/` lines are unknown
    - The ask in Needs decision
    - The milestone, and the `ignored` mark
- **FR:open.shown** (P2): Page MUST show `n of N open PRs shown` in the subtitle, with the filters applied to n
- **FR:open.empty** (P2): Page MUST say nothing waits on the owner when the queue has no rows
- **FR:open.footer** (P2): Page MUST end with a footer of summary lines
  - **FR:open.footer.live** (P2): The pending live review line MUST link each PR by number
    > - @req FR:reactor/queue/hidden.live
  - **FR:open.footer.stalled** (P2): The stalled line MUST show the count in `stalled`
    > - @req FR:reactor/queue/hidden.stalled
  - **FR:open.footer.hidden** (P2): The not-shown line MUST show the count in `hidden`
    > - @req FR:reactor/queue/hidden.count
  - **FR:open.footer.unread** (P2): The could-not-read line MUST show the count in `unread` when it is set
    > - @req FR:reactor/queue/hidden.unread

### FR:details: Read a row's detail

Project Maintainer needs the short text behind a row so that a one-line row stays one line.

- **FR:details.toggle** (P1): Page MUST toggle a row's details on a click anywhere on the row
  - **FR:details.toggle.controls** (P1): Page MUST leave a click on a link, the action select, or the chevron button to that control
  - **FR:details.toggle.none** (P2): Page MUST show no chevron for a row with no details
  - **FR:details.toggle.inside** (P2): Page MUST NOT toggle on a click inside open details, or on a click that ends a text selection
- **FR:details.content** (P1): Details MUST show the fields the group carries:
  - The pending action and its age
  - Context, problem, and proposal
  - The blocker or the reason
  - Numbered live test steps
  - Other report items
  - The author, for a PR the owner did not write
  - The age of the WIP label, in the Autopilot sweep group
  - The failure of a saved action that did not run

### FR:filter: Narrow the board

Project Maintainer needs to narrow the board to one repo, one milestone, or one search so that they work through one slice at a time.

- **FR:filter.repo** (P1): Page MUST show one chip per repo
  - **FR:filter.repo.group** (P2): Page MUST group the chips in the containers the policy names
  - **FR:filter.repo.sort** (P2): Page MUST sort each container by count, highest first
  - **FR:filter.repo.tip** (P3): Chip MUST show the long repo name on hover
  - **FR:filter.repo.order** (P2): Page MUST order the containers as the queue lists the projects
  - **FR:filter.repo.emoji** (P2): Chip MUST show the repo emoji its rows carry, else a fixed emoji from the repo name
- **FR:filter.milestone** (P1): Page MUST show a milestone chip row with:
  - A `Latest` chip
  - A chip for each selected milestone
  - A menu of every milestone
  - **FR:filter.milestone.multi** (P1): Page MUST combine selected milestones with OR
  - **FR:filter.milestone.sort** (P2): Page MUST sort milestones by earliest due date, undated by count, and `None` last
  - **FR:filter.milestone.latest** (P2): The `Latest` chip MUST select the rows marked `latest`
    > - @req FR:reactor/queue/rows.milestone.latest
  - **FR:filter.milestone.expand** (P2): Page MUST expand every group when a milestone is selected
  - **FR:filter.milestone.menu** (P2): The menu MUST close on an outside click or `Escape`
    - **FR:filter.milestone.menu.sort** (P2): The menu MUST sort milestones by repo name, then due date with undated last, then milestone name, with `None` last
    - **FR:filter.milestone.menu.item** (P2): Each menu item MUST show the repo emoji, the repo name, the milestone, and its count
  - **FR:filter.milestone.name** (P2): Page MUST treat milestones of one name in many repos as one chip
    - The chip label MUST start with the emoji of each of those repos
    - The chip MUST show its count and, on hover, the repos and the earliest due date
  - **FR:filter.milestone.latest.tip** (P3): The `Latest` chip MUST show the latest milestone of each repo on hover
- **FR:filter.search** (P1): Page MUST filter by number, title, repo, feature, and subject as the owner types
- **FR:filter.combine** (P1): Page MUST combine repo, milestone, and search with AND
- **FR:filter.counts** (P1): Chip counts MUST reflect the other active filters, the snooze, and the search
  - **FR:filter.counts.order** (P2): Chip order MUST use the unfiltered counts
  - **FR:filter.counts.zero** (P2): Page MUST keep a zero-count chip visible and dim it

### FR:act: Set an action on a PR

Project Maintainer needs to pick what happens next on a PR in the row itself so that the board and the saved action never drift.

- **FR:act.select** (P1): Row MUST offer one action select with Done, Review, Snooze, Approve, Autopilot, Sweep, Live test, and Comment
  > - @req FR:reactor/actions/set.kinds
  - **FR:act.select.focus** (P2): Select MUST leave out Autopilot for a PR in a focus repo
    - Page MUST match the repo without regard to case
  - **FR:act.select.clear** (P2): Select MUST show `✖ Clear` and the emoji of the set action as its first option while an action is set
- **FR:act.comment** (P1): Page MUST open a comment box on Comment and save it on `Cmd+Enter` or `Ctrl+Enter`
  > - @req FR:reactor/actions/comment.@http
  - **FR:act.comment.edit** (P2): Row MUST show a saved comment with Edit and Clear
  - **FR:act.comment.keep** (P2): Row MUST stay open while the owner types
  - **FR:act.comment.box** (P2): The open comment box MUST fill the row width and offer Save, Cancel, and Clear
- **FR:act.open** (P1): Page MUST open every PR link through the host, never through the page
- **FR:act.nomerge** (P1): Page MUST NOT merge, approve, or close a PR itself in any host
  - Approve and Autopilot are saved as actions and run by the repo's own tools
- **FR:act.run** (P2): Page MUST offer one Run actions button that asks the host to run every saved action
  > - @req FR:reactor/actions/run.@http
  - **FR:act.run.confirm** (P1): Page MUST list the `approve` and `autopilot` actions when the host asks for a go
    - Page MUST run them only after the owner confirms the list
    > - @req FR:reactor/actions/run.list
  - **FR:act.run.report** (P2): Page MUST show a failed action's message beside its row and the failed count after a run

### FR:state: Know when the board is loading, failed, old, or limited

Project Maintainer needs to see what the page is doing so that a slow or failed read never looks like an empty board.

- **FR:state.loading** (P2): Page MUST show a loading line until the first queue arrives
  - **FR:state.loading.step** (P1): Page MUST show the step the host reports in the loading line
    - Steps: signing in, listing PRs for each owner (n of m), reading each PR (n of m), reading details
    - **FR:state.loading.step.poll** (P2): Page MUST ask the host for the step once a second while it loads
  - **FR:state.loading.own** (P1): Page MUST say that only the owner's own repos are read, when the host reports it
    - **FR:state.loading.own.how** (P1): Page MUST say in that line how to add owners
    - **FR:state.loading.own.states** (P1): Page MUST show that line in the loading, error, and empty states
- **FR:state.limit** (P1): Page MUST show a banner when the queue carries a rate limit time
  - **FR:state.limit.text** (P1): Banner MUST read `Rate limited. Retry at HH:MM.`
  - **FR:state.limit.queue** (P1): Page MUST keep showing the queue below the banner
- **FR:state.error** (P2): Page MUST show the host's error message when the read fails
  - **FR:state.error.retry** (P2): Page MUST offer a retry button beside the message
- **FR:state.live** (P2): Page MUST re-read the queue when the host signals a change
- **FR:state.refresh** (P2): Page MUST offer a refresh button that asks the host to refresh
- **FR:state.age** (P2): Page MUST show when the queue was last read, with its relative age
  - **FR:state.age.place** (P2): Page MUST put the as-of text at the top right, opposite the title
- **FR:state.crash** (P2): Page MUST show the Genesis error screen when it throws while it renders

### FR:keep: Keep my place

Project Maintainer needs the page to stay as they left it so that a refresh or a restart never undoes their view.

- **FR:keep.save** (P1): Page MUST save which groups are open, which rows show details, and the repo and milestone selections
- **FR:keep.defaults** (P1): Page MUST open only the approval, decision, review, and live test groups on first load
- **FR:keep.owner** (P1): Page MUST change an open or closed group only on the owner's own toggle
  - A refresh, a filter, or a PR change never changes it
- **FR:keep.restore** (P1): Page MUST restore the saved state on the next start

### FR:look: See the board in the Genesis look

Project Maintainer needs the page to look like every Genesis app so that it follows their theme and reads the same in light and dark.

- **FR:look.region** (P1): Page MUST render inside a Genesis theme region
  - **FR:look.region.theme** (P1): Page MUST follow the `ui.theme` setting, with `auto` as the default
- **FR:look.values** (P1): Page MUST take every color, font, space, radius, and motion value from the Genesis `--gen-` values
  - **FR:look.values.none** (P1): Page MUST NOT declare a color or font family of its own
  - **FR:look.values.known** (P2): Page MUST use only `--gen-` names that Genesis declares
- **FR:look.controls** (P1): Page MUST build its buttons, links, and banners from Fluent UI components
- **FR:look.words** (P2): Page MUST read every word from the active Genesis i18n catalog, with English as the base

## Data Model

- **FR:$queue-host** (P1): **`QueueHost`** — What a shell gives the page.
  - `queue` (function) — Returns the queue (@req FR:reactor/queue/$queue-list)
  - `subscribe` (function) — Takes a callback, returns an unsubscribe function
  - `act` (function) — Takes an action (`refresh`) and resolves when done
  - `open` (function) — Takes a PR url and shows it outside the page
  - `actions` (function, optional) — Returns the saved actions and comments (@req FR:reactor/actions/$pr-action)
  - `setAction` (function, optional) — Saves or clears the action of one PR
  - `setComment` (function, optional) — Saves or clears the comment of one PR
  - `state` (function, optional) — Reads and saves the page state of `FR:keep.save`
  - `status` (function, optional) — Returns the read step and the own-repos flag (@req FR:reactor/queue-feed/fresh.@http.status)

## Architecture Constraints

None

## External Dependencies

- `@xerilium/genesis-ui` — values, themes, and the theme region, through the adapter file
- `@xerilium/genesis-core` — config, errors, and i18n, through the adapter file
- `@fluentui/react-components` — buttons, links, and banners
