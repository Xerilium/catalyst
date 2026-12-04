---
id: reactor/ui
title: Reactor UI
description: Host-agnostic page that shows the queue, one detail per PR, and the footer lines.
dependencies:
  - reactor/queue
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor UI

## Purpose

Show the queue as one ordered page where each PR opens in one click, the same way in every host.

## Scenarios

### FR:open: Open Reactor and see what to do now

Project Maintainer needs to open the page and see the PRs that wait on them so that they know what to do first.

- **FR:open.@page** (P1): Interface: `<QueuePage host={host} />`
- **FR:open.input** (P1): Host (@req FR:$queue-host) — supplies the queue, change events, actions, and link-out
- **FR:open.count** (P1): Page MUST show the count of rows as the one number, in the title
  - **FR:open.count.title** (P2): Page MUST put the same number in the document title, `Reactor (n)`
- **FR:open.rows** (P1): Page MUST show one row per PR in the order of the queue
  > - @req FR:reactor/queue/list.order
  - **FR:open.rows.fields** (P1): Row MUST show rank, action, title, `repo#n`, reason, and minutes
  - **FR:open.rows.link** (P1): Page MUST make the PR reference a link to the PR
  - **FR:open.rows.words** (P2): Row text MUST total fewer than 20 words
    - **FR:open.rows.words.title** (P2): Row MUST cut the title to fit the word limit
- **FR:open.empty** (P2): Page MUST say nothing waits on the owner when the queue has no rows
- **FR:open.footer** (P2): Page MUST end with one line each for pending live review, stalled PRs, PRs not shown, and PRs that could not be read
  - **FR:open.footer.live** (P2): The pending live review line MUST link each PR by number
    > - @req FR:reactor/queue/hidden.live
  - **FR:open.footer.stalled** (P2): The stalled line MUST show the count in `stalled`
    > - @req FR:reactor/queue/hidden.stalled
  - **FR:open.footer.hidden** (P2): The not-shown line MUST show the count in `hidden`
    > - @req FR:reactor/queue/hidden.count
  - **FR:open.footer.unread** (P2): The could-not-read line MUST show the count in `unread` when it is set
    > - @req FR:reactor/queue/hidden.unread

### FR:act: Open the top PR in one click

Project Maintainer needs to open the top PR in one click so that the next action takes no hunting.

- **FR:act.select** (P1): Page MUST select the first row on load and select a row on click
- **FR:act.primary** (P1): Page MUST show the row action as the one primary button, which opens the PR
- **FR:act.open** (P1): Page MUST open every PR link through the host, never through the page
- **FR:act.nomerge** (P1): Page MUST NOT offer merge, approve, or close in any host

### FR:state: Know when the queue is loading, failed, or old

Project Maintainer needs to see what the page is doing so that a slow or failed read never looks like an empty queue.

- **FR:state.loading** (P2): Page MUST show a loading line until the first queue arrives
- **FR:state.limit** (P1): Page MUST show a banner when the queue carries a rate limit time
  - **FR:state.limit.text** (P1): Banner MUST read `Rate limited. Retry at HH:MM.`
  - **FR:state.limit.queue** (P1): Page MUST keep showing the queue below the banner
- **FR:state.error** (P2): Page MUST show the host's error message when the read fails
  - **FR:state.error.retry** (P2): Page MUST offer a retry button beside the message
- **FR:state.live** (P2): Page MUST re-read the queue when the host signals a change
- **FR:state.refresh** (P2): Page MUST offer a refresh button that asks the host to refresh
- **FR:state.age** (P2): Page MUST show how long ago the queue was read

## Data Model

- **FR:$queue-host** (P1): **`QueueHost`** — What a shell gives the page.
  - `queue` (function) — Returns the queue (@req FR:reactor/queue/$queue-list)
  - `subscribe` (function) — Takes a callback, returns an unsubscribe function
  - `act` (function) — Takes an action (`refresh`) and resolves when done
  - `open` (function) — Takes a PR url and shows it outside the page

## Architecture Constraints

- **FR:arch.words** (P2): Package source MUST take every UI word from one string table in one locale

## External Dependencies

- Genesis components for the list row, through the adapter file
