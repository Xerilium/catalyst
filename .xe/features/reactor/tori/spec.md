---
id: reactor/tori
title: Reactor Tori Self-run
description: Tori watches the driver for stuck PRs by code, asks the AI only for a new problem, and pushes work forward with the actions of Reactor, with every step in a visible log.
dependencies:
  - reactor/actions
  - reactor/chat
  - reactor/queue
  - reactor/sweep-driver
---

<!-- markdownlint-disable single-title -->

# Feature: Reactor Tori Self-run

## Purpose

Keep the work moving when the owner is away: find a PR that does not progress, say why, and push it forward with the same actions the owner has, never more.

## Scenarios

### FR:run: Tori is opt-in and runs with the host

Project Maintainer needs Tori to cost nothing until they ask for her, so that she never uses AI unasked.

- **FR:run.sweep** (P1): The detector MUST run on each pass of the sweep, the worklist fill of Auto-sweep and a manual sweep, and on no timer of its own; with no sweep running there is no check. The detector is a read-only check that uses no AI and takes no action; Tori acts only on work the driver already holds, and never starts a sweep or a run
- **FR:run.fix** (P1): Setting `tori.fix` (shown as Let Tori fix problems, default off) MUST decide whether Tori acts and asks the AI; when it is off Tori finds and logs a problem and does nothing else
- **FR:help** (P2): Host MUST take a help call of a PR agent (`POST /api/tori/help` with `pr`, `need`, `why`) as an FYI in the chat of Tori, count it as unread, and, when `tori.fix` is on, take it up before any other finding; Tori never adds or changes a label and never merges
  > - @req FR:reactor/chat/tori.agent
- **FR:run.launch** (P1): The launch variables `REACTOR_TORI` and `REACTOR_AUTO_SWEEP` (`on` or `off`) MUST set Let Tori fix problems and the Auto-sweep switch for one launch, over the saved choice and with no write to it; `REACTOR_AUTO_SWEEP=on` MUST also clear a pause; a change of that setting by the owner in the page ends the override; the caps of Tori still apply
- **FR:run.offer** (P1): While `tori.fix` is off and the owner has not said Not now, `GET /api/tori/status` MUST carry `offer` with the one-time question "Want me to watch for stuck PRs and fix them?" and the cost line; `POST /api/tori/offer` with `{answer}` of `on` MUST turn the setting on, and `not-now` MUST be remembered after a restart
- **FR:run.cost** (P1): The Settings description of the toggle and the offer MUST say "Uses AI, only while a sweep runs. At most N checks per hour." with the current hourly cap; status carries it as `copy`
- ~~**FR:run.autooff**~~: [deprecated: FR:sweep-driver/auto.role] When Auto-sweep is off and actionable PRs wait, the detector MUST report one finding `auto-off` ("Auto-sweep is off with N actionable PRs"); Tori MUST NOT ask the AI about it or start Auto-sweep alone; `GET /api/tori/status` lists it in `offers`, and `POST /api/tori/start-auto` starts Auto-sweep after the owner confirms in her chat
- **FR:run.status** (P1): `GET /api/tori/status` MUST answer whether Tori fixes, the open findings, the budget (hour and day), the AI turns of the last 24 hours as `turns24h`, the cap that stopped her as `capped`, and the time of the last check

### FR:detect: The detector is code

Project Maintainer needs stuck work found by cheap, deterministic code on every pass of the sweep, so that no AI call is spent when nothing is stuck.

- **FR:detect.kinds** (P1): Detector MUST flag these as a finding: a run past its time limit (`run-long`), a queue that holds work with free sessions and nothing running (`queue-stalled`), a PR parked or held by the same cause (`parked`), a hold of the whole driver for too long (`hold-long`), and a PR that rests with a cause that has no closing evidence for too long (`resting`)
- **FR:detect.finding** (P1): Each finding MUST carry a stable `fingerprint`, a `severity` (`info`, `warning`, `error`), the `evidence` as short plain lines, the PR `key` when it has one, and when it was first seen; the same cause keeps the same fingerprint
- **FR:detect.close** (P1): A finding MUST close when its cause is gone from the snapshot, and then it is no more open

### FR:ask: The AI is asked only for a new problem

Project Maintainer needs the AI used sparingly, so that Tori costs little.

- **FR:ask.new** (P1): Tori MUST ask the AI only when a fingerprint is new, with a compact bundle of the findings and short log excerpts that holds no repo content
- **FR:ask.budget** (P1): Tori MUST ask at most `tori.maxTurnsPerHour` times in an hour (default 4), MUST back off a repeated fingerprint (the wait doubles from 10 minutes), and MUST use the model of the setting `tori.model` (default Haiku)
- **FR:ask.none** (P1): Tori MUST NOT call the AI when no finding is new, when fixing is off, or when the queue is paused

- **FR:ask.cap** (P1): Tori MUST stop at a hard daily cap `tori.maxTurnsPerDay` (default 24), log that she stopped, tell the owner once, and ask again when the turns of the last 24 hours fall under it; detection stays free of AI

### FR:tools: The tool surface

Project Maintainer needs Tori to use only what the owner has, so that she cannot do more than they can.

- **FR:tools.set** (P1): Tori MUST act only through these tools: run now, un-park, requeue, rebase, re-request review, nudge a session, stop a stuck session, refresh a PR, pause or resume the sweep, and file an anonymized issue in `Xerilium/catalyst`
  > - @req FR:reactor/sweep-driver/park
  > - @req FR:reactor/actions/refresh.one
- **FR:tools.never** (P1): Tori MUST NOT add or change a label, merge, mark ready, set Autopilot, force-push beyond the rebase of Reactor, or ask for a permission; a call outside the set is refused and logged
- **FR:tools.push** (P1): When a problem is in the remit of an agent, Tori MUST push the agent to do its job with a nudge or a sharper run that holds the evidence and the exact next step, and MUST log why the first try failed
- **FR:tools.issue** (P1): An issue Tori files MUST hold no repo, PR, or file name and no content of a PR
- **FR:tools.ladder** (P1): For a finding Tori MUST try the same action once, then a different action, then file an issue, then tell the owner

### FR:activity: The activity log and the notice

Project Maintainer needs to see what Tori did and why, and to be told only when a human is needed.

- **FR:activity.log** (P1): Every action and every finding MUST go to the activity log with what, why, the evidence, and the result; `GET /api/tori/activity` answers it, newest first, and the log survives a restart
- **FR:activity.notice** (P1): Tori MUST tell the owner only when a human is truly needed, with one notice for each fingerprint that updates in place, and a button that opens her chat; the notice MUST show in the tray of the driver with what Tori tried
- **FR:activity.off** (P1): With fixing off the log holds the finding, and the result is `not done`

### FR:heal: The healing log and the fixes

Project Maintainer needs every problem Tori healed to be counted, so that the causes that come back become fixes in the system.

- **FR:heal.log** (P1): Tori MUST keep a persisted healing log with, for each cause class: what failed, the remedies applied, the outcome (`open`, `healed`, `escalated`), a count, and when it was first and last seen
- **FR:heal.digest** (P1): `GET /api/tori/healing` MUST answer the causes ranked by how often they came back
- **FR:heal.issue** (P1): A cause that comes back 3 times MUST become one anonymized draft issue for each cause class, in the Catalyst repo for playbooks and prompts or in the Reactor repo for the app, with the root cause, a suggested fix, and the count; a draft is filed only after the owner confirms unless `tori.issues.confirm` is `false`

### FR:rows: Tori on a row

Project Maintainer needs to see which PR Tori works on, so that they do not touch it at the same time.

- **FR:rows.cause** (P1): The row of a PR that Tori works on MUST carry `detail.tori` with `state` (`fixing`, or `watching` when fixing is off), `since`, and one plain line `what`; `/api/tori/status` lists the same in `working`
  > - @req FR:reactor/queue/rows.fields
