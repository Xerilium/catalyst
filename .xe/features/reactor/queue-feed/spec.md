---
id: reactor/queue-feed
title: Reactor Queue Feed
description: Loopback host that serves the last good queue, keeps it fresh in the background, and never exposes the GitHub token.
dependencies:
  - reactor/github-connection
  - reactor/queue
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor Queue Feed

## Purpose

Give every Reactor window one fast, private source for the queue, whatever shell shows it.

## Scenarios

### FR:fresh: See a fresh queue without waiting

Project Maintainer needs the queue to appear at once and stay current so that they never wait on GitHub.

- **FR:fresh.@http** (P1): Interface: HTTP on the loopback address
  - **FR:fresh.@http.queue** (P1): `GET /api/queue`
  - **FR:fresh.@http.refresh** (P1): `POST /api/refresh`
    - **FR:fresh.@http.refresh.now** (P2): Host MUST read at once on this call, whatever the age of the queue, unless a rate limit holds
    - **FR:fresh.@http.refresh.cap** (P2): Host MUST read for a manual refresh at most once every 10 seconds
      - **FR:fresh.@http.refresh.cap.answer** (P2): Host MUST answer a refresh inside that time with status 200 and `state: "capped"` and the age of the last read, and leave the queue as it is
    - **FR:fresh.@http.refresh.result** (P1): Host MUST answer a refresh with status 200 and `{ state, readAt, added, changed, removed, limitedUntil?, ageMs? }`, where `state` is `updated` (a read changed the queue), `current` (a read changed nothing), `capped`, or `limited`
    - **FR:fresh.@http.refresh.view** (P1): `POST /api/refresh` MUST accept `{view?: string[], milestones?: string[]}`, the PRs in view as `owner/repo#n`, and refresh as `FR:github-connection/poll.view.scope` says; with no view it refreshes the whole board; milestones go to `FR:github-connection/poll.view.milestone`
    - **FR:fresh.@http.refresh.limited** (P1): Host MUST answer `state: "limited"` with `limitedUntil` when a rate limit holds and a last good queue exists, and MUST NOT read
    - **FR:fresh.@http.refresh.error** (P1): Host MUST answer a refresh whose read failed with status 502, the plain message, and `resetAt` when GitHub rate limited the read; a refresh inside the cap after a failed read MUST repeat that failure
  - **FR:fresh.@http.events** (P2): `GET /api/events`, a server-sent event stream
  - **FR:fresh.@http.status** (P1): `GET /api/status`, answers `{ step?, ownOnly? }`
    - **FR:fresh.@http.status.step** (P1): Host MUST give the step of the read in flight, and none when no read runs
      > - @req FR:reactor/github-connection/step.report
    - **FR:fresh.@http.status.own** (P1): Host MUST set `ownOnly` when no policy file is found, checked at each answer, so a file made later in Settings clears it
  - **FR:fresh.@http.state** (P1): `GET /api/state` and `PUT /api/state`, the page state as one JSON object
    - **FR:fresh.@http.state.store** (P1): Host MUST save the state to a file in `.xe/reactor` of the user's home folder, atomically
    - **FR:fresh.@http.state.shape** (P2): Host MUST answer an empty object when the saved file is missing or not an object
- **FR:banners** (P2): Host MUST serve banners that the owner or an agent writes to a file
  - **FR:banners.@http** (P2): Interface: `GET /api/banners`, answers an array of banners (@req FR:$banner)
  - **FR:banners.store** (P2): Host MUST read `banners.json` from `.xe/reactor` of the user's home folder on each request
  - **FR:banners.empty** (P2): Host MUST answer an empty array when the file is missing or not an array
  - **FR:banners.shape** (P3): Host MUST ignore an entry that has no title or severity
- **FR:sessions** (P3): Host MAY match open Claude sessions to PRs by PR number and checkout folder, and give them to the queue
  - **FR:sessions.file** (P3): Host MUST read the sessions from `sessions.json` in `.xe/reactor` of the user's home folder, each `{url, title?, archived?, prNumber, cwd}`
  - **FR:sessions.skip** (P3): Host MUST skip archived sessions
  - **FR:sessions.folder** (P3): Host MUST take the checkout folder from `queue.checkouts`, with no default folder
    - With none set, a session matches when a part of its folder path is named for the repo
- **FR:fresh.output** (P1): `GET /api/queue` answers with the queue (@req FR:reactor/queue/$queue-list)
- **FR:fresh.cache** (P1): Host MUST answer from the last good queue and refresh it in the background
  - **FR:fresh.cache.stale** (P2): Host MUST refresh in the background only when the queue is older than 60 seconds
  - **FR:fresh.cache.first** (P2): Host MUST wait for the first read when it has no queue
  - **FR:fresh.cache.keep** (P2): Host MUST keep the last good queue when a read fails
  - **FR:fresh.cache.disk** (P1): Host MUST save each good queue to a file in `.xe/reactor` of the user's home folder
    - **FR:fresh.cache.disk.start** (P1): Host MUST show the saved queue at once, in under one second, on the next start
    - **FR:fresh.cache.disk.token** (P2): The saved file MUST hold no token
    - **FR:fresh.cache.disk.shape** (P2): Host MUST ignore a saved file that is not a queue
      - **FR:fresh.cache.disk.shape.version** (P2): Host MUST keep the rows of a saved queue that has an older row shape visible, marked `stale`, with the fields whose shape changed (the test steps) left out, while its rows are read again from the saved facts
    - **FR:fresh.cache.disk.atomic** (P2): Host MUST write the saved file atomically
      - **FR:fresh.cache.disk.atomic.clean** (P2): Host MUST remove the temp file of a save that fails, and any temp file an earlier run left
- **FR:fresh.exclude** (P1): Host MUST NOT answer any queue that holds a PR from a repo or PR the policy excludes
  - **FR:fresh.exclude.saved** (P1): Host MUST apply the current policy to the saved queue, the cached queue, and a queue held for a rate limit before it answers, as `FR:queue/mine.excluded.apply`
  - **FR:fresh.exclude.save** (P1): Host MUST apply a saved policy to the queue it answers next, without waiting for a read
- **FR:fresh.limit** (P1): Host MUST keep serving the last good queue when GitHub rate limits a read
  - **FR:fresh.limit.time** (P1): Host MUST serve the reset time with that queue
  - **FR:fresh.limit.hold** (P1): Host MUST NOT read GitHub again before the reset time
- **FR:fresh.log** (P2): Host MUST write an app log of plain JSON lines, one per event, in `~/.xe/reactor/logs`, built with `node:path`
  - **FR:fresh.log.events** (P2): Host MUST log each read (start, duration, rows, requests, and requests GitHub answered 304), each rate limit with its reset time, each failed read, each refresh request including one the cap answered, and each PR action, one-PR refresh, and agent dispatch record
  - **FR:fresh.log.private** (P1): Log MUST hold no token, credential, or request header, no mail address, and no user name in a path; the files of the log MUST stay at five at most
  - **FR:fresh.log.rotate** (P2): Host MUST keep the log to at most five files of 2 MB each, moving each file one place older when the newest is full and dropping the oldest
  - **FR:fresh.log.@http** (P2): `POST /api/log/open` opens the log in the system's default app, and `POST /api/log/reveal` shows it in the system file manager; the host answers 204 and no route returns log entries
  - **FR:fresh.log.swap** (P3): Host MUST write the log through one small module, so a later logger replaces it with no other change
- **FR:fresh.events** (P2): Host MUST send a change event after each refresh that changes the queue
- **FR:fresh.config** (P1): Host MUST keep every setting in one config file: the file in `REACTOR_QUEUE_CONFIG`, else `.xe/config/reactor.json` in the user's home folder, and MUST keep runtime state (the queue cache, saved actions, banners, dispatch records, the log, and the Sweep Manager folder) apart from it, under `.xe/reactor` in the home folder
  - **FR:fresh.userdir** (P2): Host MUST build the home folder paths with `os.homedir()` and `node:path`, so they hold on every OS
    - **FR:fresh.userdir.override** (P2): The Reactor folder MUST follow `REACTOR_DIR` when it is set; every test, and the mock runner of the web shell, MUST set it to a temp folder, so none writes a log or state to the real `~/.xe`
  - **FR:fresh.userdir.atomic** (P3): Host MUST write each state file beside it, then rename it in place, and retry the rename up to 5 times when another program holds the file
  - **FR:fresh.userdir.migrate** (P2): Host MUST move each file an earlier build kept in `.catalyst` of the home folder to its new place once, copy then remove, never over a file that is there, log each move, and leave a file whose `REACTOR_*_FILE` override is set
  - **FR:fresh.config.import** (P2): Host MUST copy the first `.xe/config/reactor.json` found from the app's own folder up (else `.catalyst/reactor.json` of the home folder) to the user-level file once when that file does not exist, never overwrite it, and never change or remove the original
  - **FR:fresh.config.user** (P2): Host MUST read and write only the user-level file; a project `.xe/config/reactor.json` is not looked up
  - **FR:fresh.config.path** (P2): Host MUST build every path with `node:path`, with no fixed separator and no `~`
- **FR:fresh.error** (P1): Host MUST answer a failed first read with a status 502 and the readable message
  > - @req FR:reactor/queue/list.exit
  - **FR:fresh.error.watch** (P2): Host MUST tell the driver about each failed read and each good read after it
  - **FR:fresh.userdir.atomic.lazy.fail** (P2): Host MUST report a lazy write that fails to the watchers of writes, keep its text for reads, and try it again with a growing wait until it works
  - **FR:fresh.userdir.atomic.watch** (P3): Host MUST tell the driver about each failed write of a state file, with its code, and about the first good write after it
  - **FR:fresh.cache.marked** (P2): Host MUST mark the rows of a saved list as cached until one read of the session confirms them
  - **FR:fresh.userdir.atomic.full** (P3): Host MUST keep the old state file and leave no part file when the disk fills during a write, and MUST NOT rename a file that holds less than the whole text
  - **FR:fresh.error.plain** (P1): Host MUST word each failed read as one plain sentence that names the cause and the fix
    - Causes: no token, a rejected sign-in, no network, a rate limit with its retry time, a config file that is missing or not JSON

### FR:edit: Change my repo rules from the app

Project Maintainer needs to change which repos the board includes, and how they look, from the app so that they never hand-edit the policy file.

- **FR:edit.@http** (P1): Interface: HTTP on the loopback address
  - **FR:edit.@http.get** (P1): `GET /api/policy`, answers `{ file, values, repos }`, where `values` holds the `queue.*` strings and `repos` lists `{ repo, collection, excluded }`
  - **FR:edit.@http.put** (P1): `PUT /api/policy`, takes an object of `queue.*` strings and answers the same shape
  - **FR:edit.@http.search** (P2): `GET /api/policy/search?q=`, answers up to 20 `owner/repo` names from GitHub that match q
- **FR:edit.keys** (P1): Host MUST accept only the keys of the one settings list that Host and the Settings window share, and MUST answer each of them in `values`
  - Repo rules: `queue.owners`, `queue.exclude-repos`, `queue.emoji`, `queue.names`, `queue.collections`, `queue.collection-icons`, `queue.first-repos`, `queue.repo-commands`, `queue.checkouts`
  - Sweep driver: `queue.agent.maxWorkers`, `queue.agent.auto`, `queue.agent.autoMin`, `queue.agent.maxSessions`, `queue.agent.maxServers`, `queue.agent.cpu`, `queue.agent.mem`, `queue.agent.timeoutMin`, `queue.agent.maxRetries`, `queue.agent.serverPattern`, `queue.agent.allow`, `queue.agent.deny`, `queue.agent.chief`, `queue.agent.input`, `queue.driver.nearPercent`
  - Cloud: `queue.agent.runIn`, `queue.agent.runIn.repos`, `queue.agent.runIn.collections`, `queue.agent.cloudMax`, `queue.agent.cloudTimeoutMin`
  - Poll: `queue.poll.fast-floor`, `queue.poll.idle`, `queue.poll.max`, `queue.poll.discover`
  - **FR:edit.keys.one** (P1): Every key that Host or the Settings window saves MUST be in the settings list, so no save fails on a key the app itself writes
  - **FR:edit.keys.reject** (P1): Host MUST answer status 400 for an unknown key or a value that is not a string
  - **FR:edit.keys.legacy** (P2): Host MUST answer an old `queue.projects` and `queue.project-icons` as `queue.collections` and `queue.collection-icons` when the new key is not set, and drop the old key when it saves the new one
  - **FR:edit.keys.ignore** (P2): Host MUST keep a `queue.ignore` key it finds in the file, MUST NOT show it, and MUST NOT accept it in a save
- **FR:edit.store** (P1): Host MUST write the keys to the policy file of `FR:fresh.config`, and keep every other key in it
  - **FR:edit.store.new** (P2): Host MUST create `.xe/config/reactor.json` in the user's home folder when it does not exist
  - **FR:edit.store.atomic** (P2): Host MUST write the file atomically
  - **FR:edit.store.path** (P2): Host MUST build every path with `node:path`, with no fixed separator and no `~`
- **FR:edit.live** (P1): Host MUST apply a saved policy to the next read with no restart
  - **FR:edit.live.read** (P1): Host MUST start a read at once after a save
  - **FR:edit.live.event** (P2): Host MUST send a change event after a save
- **FR:edit.search.private** (P2): Host MUST read GitHub for a search on the owner's sign-in and send no token to the window

### FR:private: Keep my GitHub token private

Project Maintainer needs the host to reach GitHub on their sign-in so that nothing outside the host can read the token or use it.

- **FR:private.token** (P1): Host MUST NOT send a GitHub token to the window or in any response
  > - @req FR:reactor/github-connection/auth.token.private
- **FR:private.answer** (P1): Host MUST answer every request, a page it cannot read or a handler that throws included, with a plain 500 and never an empty response
- **FR:private.loopback** (P1): Host MUST listen on the loopback address only
- **FR:private.origin** (P1): Host MUST reject a request whose `Host` or `Origin` header is not the host's own address
- **FR:private.write** (P1): Host MUST write to GitHub only on the owner's explicit click, or in an automatic step that `FR:private.write.allow` lists, with the owner's own token inside the host process
  - **FR:private.write.allow** (P1): Host MAY make only the writes in this list, and its writer MUST NOT merge
    - On the owner's click: approve a PR, request changes, mark a draft ready for review, and request a review again
    - On the owner's click: add or remove an action label, create the Autopilot label in a repo, and set the assignees
    - On the owner's click: set, remove, or create a milestone, and add or remove a `Depends on` line in a PR body
    - On the owner's click or confirmation: post a PR comment, close a PR, create an issue, and open a Catalyst install or upgrade PR
    - Automatic: add, create, or remove the WIP label, run failed checks again, and keep one Reactor context comment on a PR
    - Automatic: resolve a review thread, post the result of a run as a comment, create an issue for a follow-up, and ask a dependency bot to rebase
  - **FR:private.write.audit** (P2): Host MUST record each write in a local log with the time, the PR, and the step, and never the token
  - **FR:private.body** (P2): Every route that reads a JSON body MUST read it through one helper with one size limit, and MUST answer 400 for a body that is not JSON and 413 for one that is too big, never treat it as an empty body
  - Every other write runs through the Catalyst CLI in the PR's own repo, and the only merge is `npx catalyst pr {number}` on an Autopilot PR whose gates are green
- **FR:private.session** (P1): Host MUST answer an `/api/` request only when it carries the secret of this launch, so another local process cannot call the host
  - **FR:private.session.cookie** (P1): Host MUST make a new random secret at each start, take it once from the address the shell or the web shell opens, and keep it in an `HttpOnly`, `SameSite=Strict` cookie

## Data Model

- **FR:$banner** (P2): **`Banner`** — One problem that touches many PRs.
  - `sev` (string) — `critical`, `warning`, or `info`
  - `title` (string) — One line
  - `detail` (string[]) — Paragraphs
  - `prs` (string[]) — Affected `owner/repo#n` keys

## Performance Budget

Measured on a real 296-PR board (24 Dec 2026, offline fixtures reproduce the shapes). Budgets are enforced by `apps/reactor/tests/perf-budget.test.ts`.

| Measure | Before | After | Budget |
| --- | --- | --- | --- |
| Poll state written per unchanged read | 14.7 MB (whole file, every read) | 2.1 KB (clock file only) | <= 5 KB |
| Disk written per day, state files (about 1,600 reads) | about 23 GB | about 3 MB plus one 14.7 MB write per PR change | -- |
| Event-loop block per unchanged read (stringify + write) | about 60 ms (40 + 20) | about 1 ms (compare by counter; the write is gone) | <= 10 ms |
| Start: saved PR facts read before the host listens | 100 to 600 ms (14.7 MB parse and serialize) | 0 ms (read after listen) | 0 |
| `GET /api/queue` bytes when the list is unchanged | 348 KB every call | 0 body bytes (304) | 0 |
| List compare per read | 2 stringifies of 348 KB | 1 stringify (last text kept) | <= 1 |
| Saved PR facts, whole board (296 PRs) | 14.7 MB | 11.8 MB (-20%) | -- |
| Saved facts, heaviest PR | 816 KB | 371 KB | -- |
| Write log, total | unbounded (244 KB and growing) | <= 5 MB (rolls at 1 MB) | <= 5 MB |
| Log size | 5 files x 2 MB | unchanged | <= 10 MB |

- **NFR:perf.state** (P1): Host MUST NOT rewrite the saved PR facts when no PR changed in a read; the repo times and the quota MUST go to a small file of their own
- **NFR:perf.queue.etag** (P2): Host MUST answer `GET /api/queue` with an `ETag` and status 304 with no body when the client sends the same tag
- **NFR:perf.queue.rev** (P2): Host MUST answer `GET /api/queue` from the text it built before while the list and a revision number of the overlay are unchanged (at most 250 ms old), with no overlay, no stringify, and no hash
- **NFR:perf.compare** (P3): Host MUST NOT serialize the last list again to compare it with the next
- **NFR:error.plain** (P1): Host MUST send each error answer to the page as one plain sentence that names the cause: no stack trace, no class name, no raw JSON, no system code such as ENOENT, and no user name in a path; every route MUST answer through the one JSON function that enforces this; each event of a stream and each notice text or cause that comes from an error MUST read the same way, and a stream route MUST write its events through one function
- **NFR:perf.log** (P2): Host MUST keep the log under 10 MB in total
- **NFR:perf.compare.facts** (P2): Host MUST find that no saved PR changed without serializing the PRs again; a PR is serialized again only when its facts or its checks changed
- **NFR:perf.start** (P2): Host MUST NOT read the saved PR facts while it starts; it reads them after it listens, or at the first call that needs them
- **NFR:perf.facts** (P2): Host MUST keep at most 500 characters of each review body and 200 of each comment in a resolved or outdated thread, because no rule reads more; every other text, author, link, and id stays whole
- **NFR:perf.audit** (P2): Host MUST roll the write log at 1 MB and keep at most 4 older files, so the write log stays under 5 MB in total
- **NFR:perf.budget** (P2): Tests MUST fail when a read of an unchanged board writes more than 5 KB, or when an unchanged `GET /api/queue` sends a body

## Architecture Constraints

None

## External Dependencies

None
