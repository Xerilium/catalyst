---
id: playbook-triggers
title: Playbook Triggers
description: Run playbooks at set times with no token cost while idle.
dependencies:
  - cli-engine
---

<!-- markdownlint-disable single-title -->

# Feature: Playbook Triggers

## Purpose

Run playbooks at set times without spending tokens while idle. The scheduler decides if a playbook must run and starts it. It never does the work itself and never calls a model.

## Scenarios

### FR:config: Trigger Configuration

Developer needs to declare when a playbook runs in a file that people can review, so that timed work is data and not shell code.

- **FR:config.@yaml** (P1): Interface: `.xe/schedules/{id}.yaml` in a registered repo, and `~/.config/catalyst/schedules/{id}.yaml` for jobs that cover many repos
- **FR:config.input** (P1): Schedule (@req FR:$schedule) — one per file
- **FR:config.id** (P1): Loader MUST reject a schedule whose `id` differs from its file name
- **FR:config.invalid** (P1): Loader MUST report each invalid schedule by file and field and keep the other schedules
- **FR:config.unknown-keys** (P2): Loader MUST reject unknown keys
- **FR:config.cwd.warn** (P3): Loader SHOULD warn when a user-scope schedule names a playbook path with no `run.cwd`
- **FR:config.triggers** (P1): Loader MUST accept only `cron`, `every`, and `at` triggers in `on`
  - **FR:config.triggers.unknown** (P2): Loader MUST reject any other trigger type by name
- **FR:config.check** (P1): Loader MUST reject a check (`gate`) that names neither a `script` nor a `playbook`
  - **FR:config.check.timeout** (P2): Loader MUST reject a check timeout over ten minutes
- **FR:config.script-path** (P1): Loader MUST reject a repo-scope `script` that is outside the repo's `.xe/` folder
- **FR:config.secrets** (P1): Loader MUST reject an `env` entry that is not a bare variable name
- **FR:config.ai-check** (P2): Loader MUST warn when `run.ai` is true and no check exists
- **FR:config.default-branch** (P1): Repo schedules MUST load only while the checkout is on its default branch
- **FR:config.output** (P1): Loaded schedules with their scope, plus warnings

### FR:trigger: Trigger Times

Developer needs each trigger to give exact run times that repeat the same way, so that every machine agrees on when a playbook runs.

- **FR:trigger.input** (P1):
  - Trigger (string) — `cron`, `every`, or `at` from the schedule
  - Window (string) — start and end times to list
  - Time zone (string) — IANA name; default is the machine zone
- **FR:trigger.cron** (P1): Scheduler MUST run the playbook at each local time that matches the five `cron` fields
  - **FR:trigger.cron.fields** (P2): Scheduler MUST support `*`, lists, ranges, and steps in every field
  - **FR:trigger.cron.dow** (P2): Scheduler MUST run when the day of month or the day of week matches, if both are set
  - **FR:trigger.cron.gap** (P1): Scheduler MUST run once a time that falls in a daylight-saving gap, moved forward by the length of the gap
  - **FR:trigger.cron.overlap** (P1): Scheduler MUST run once a time that falls in a daylight-saving overlap, at its first occurrence
- **FR:trigger.every** (P1): Scheduler MUST run the playbook at each multiple of the `every` interval, counted from the Unix epoch
  - **FR:trigger.every.units** (P2): Scheduler MUST accept the interval units `m`, `h`, and `d`
  - **FR:trigger.every.minimum** (P2): Loader MUST reject an interval under five minutes
- **FR:trigger.at** (P1): Scheduler MUST run the playbook once at the `at` time
- **FR:trigger.output** (P1): Run times — oldest first, with no repeats across triggers

### FR:catchup: Catch-up

Developer needs missed and repeated run times to work in a predictable way, so that a laptop that was asleep runs a job once and not six times.

A run time is missed when the machine was off or asleep at that time. Catch-up decides if the scheduler runs the missed time after the machine wakes.

- **FR:catchup.input** (P1):
  - Now (string) — current time
  - First tick (string) — time the scheduler first saw the schedule
  - History (@req FR:$ledger-event) — events for this schedule
- **FR:catchup.dedupe** (P1): Scheduler MUST NOT start a run for a time that already has a `done` or `skip` event
  - A run is identified by `{id}@{run time}`
- **FR:catchup.grace** (P1): Scheduler MUST treat a run time as missed only five minutes after that time
  - **FR:catchup.grace.on-time** (P1): Scheduler MUST run a time inside the five minutes, whatever the `catch-up` value
- **FR:catchup.policy** (P1): Scheduler MUST apply the schedule's `catch-up` value to missed run times
  - **FR:catchup.policy.latest** (P1): Scheduler MUST run only the newest missed time when `catch-up` is `latest`, the default
  - **FR:catchup.policy.all** (P2): Scheduler MUST run every missed time, oldest first, when `catch-up` is `all`
  - **FR:catchup.policy.none** (P2): Scheduler MUST run no missed time when `catch-up` is `none`
  - **FR:catchup.policy.record** (P2): Scheduler MUST record each missed time it does not run as a `missed` event
- **FR:catchup.max-age** (P2): Scheduler MUST NOT catch up a missed time older than the schedule's `max-age`
- **FR:catchup.first-tick** (P2): Scheduler MUST NOT run times before the first tick of a schedule, except an `at` time inside `max-age`
- **FR:catchup.output** (P1): Run times that must run — oldest first, each with its identifier

### FR:tick: Heartbeat Tick

Developer needs one cheap check each time the OS wakes, so that the model starts only when work exists.

- **FR:tick.@cli** (P1): Interface: `catalyst schedule tick`
- **FR:tick.input** (P1): The user-scope schedules and the schedules of every registered repo
- **FR:tick.tokens** (P1): Tick MUST NOT call an AI provider
- **FR:tick.stop** (P1): Tick MUST start nothing while a `STOP` file is in the state folder
  - **FR:tick.stop.late** (P2): Tick MUST start nothing when a `STOP` file or a pause appears while its check runs
    - Tick keeps that run time open for catch-up after resume
- **FR:tick.paused** (P1): Tick MUST skip a paused or disabled schedule
- **FR:tick.host** (P2): Tick MUST skip a schedule whose `host` differs from the machine name
- **FR:tick.check** (P1): Tick MUST run the check for each run time before it starts a run
  - **FR:tick.check.contract** (P1): The check MUST print `run` or `skip` as the first word of its last output line
  - **FR:tick.check.skip** (P1): Tick MUST record a `skip` event with the reason and start nothing when the check prints `skip`
  - **FR:tick.check.error** (P1): Tick MUST record a `failed` event when the check exits with an error, times out, or prints neither word
  - **FR:tick.check.timeout** (P2): Tick MUST stop a check after its timeout, 30 seconds by default
- **FR:tick.start** (P1): Tick MUST start `catalyst run` for the schedule's playbook in a detached process when the check prints `run`
  > - @req FR:cli-engine/run.execute
  - **FR:tick.start.inputs** (P1): Tick MUST pass each `run.inputs` entry as `--input key=value`
  - **FR:tick.start.cwd** (P2): Tick MUST run in the repo root, or in `run.cwd` for user scope
- **FR:tick.concurrency** (P1): Tick MUST NOT start a schedule while a live run of it holds its lock
  - **FR:tick.concurrency.stale** (P2): Tick MUST clear a lock whose process no longer exists
    - **FR:tick.concurrency.stale.expired** (P2): Tick MUST clear a lock older than the run timeout plus five minutes
  - **FR:tick.concurrency.check** (P1): Tick MUST hold the schedule's lock while its check runs
  - **FR:tick.concurrency.owner** (P2): Tick and worker MUST clear only a lock that belongs to their own run
- **FR:tick.env** (P1): Tick MUST pass the child process only `PATH`, `HOME`, `USERPROFILE`, `SystemRoot`, and the variables named in `env`, read from `~/.config/catalyst/env`
  - **FR:tick.env-mode** (P2): Tick MUST ignore the env file and warn when other users can read it
- **FR:tick.exit** (P2): Tick MUST exit 0 when it finishes, whatever the schedules did
- **FR:tick.output** (P2): Silent on success; one stderr line for each failed schedule and each new load warning

### FR:worker: Run Worker

Developer needs a started run to finish, retry, and stop on its own, so that no tick waits for a long run.

- **FR:worker.@cli** (P2): Interface: `catalyst schedule exec <id> --scope <key> --key <key> --slot <ms>` (internal; started by tick and `run`)
- **FR:worker.events** (P1): Worker MUST record `start`, then `done`, `failed`, or `timeout`, each with the run identifier
- **FR:worker.timeout** (P1): Worker MUST stop the whole process tree when the run exceeds `timeout`, 1 hour by default
- **FR:worker.retry** (P1): Tick MUST restart a failed or timed-out run after `retry.backoff` until `retry.max` retries are used
  - **FR:worker.retry.on** (P2): Tick MUST retry only the causes listed in `retry.on`
- **FR:worker.pause** (P1): Tick MUST pause a schedule that used all its retries and record one `escalated` event
  - **FR:worker.pause.manual** (P2): Tick MUST NOT pause a schedule for a failed manual run
- **FR:worker.dead** (P2): Tick MUST record a `failed` event for a lock whose process ended with no end event, including before `start`
- **FR:worker.release** (P1): Worker MUST release the lock when it ends
- **FR:worker.diagnose** (P2): Worker MUST write the last 8 KB of stderr of a failed run to a log in the state folder
  - Worker never writes it to the ledger

### FR:ledger: Run Ledger

Developer needs a lasting record of every decision, so that "did it run, and why not" has an answer.

- **FR:ledger.@file** (P1): Interface: `~/.cache/catalyst/schedule/{scope}/runs.jsonl`, and `{scope}/state/{id}.json` for each schedule
  - **FR:ledger.@file.override** (P3): The folder MAY move with `CATALYST_SCHEDULE_STATE`
- **FR:ledger.append** (P1): Scheduler MUST append one JSON line for each event and never rewrite a line
- **FR:ledger.events** (P1): Scheduler MUST write only these event types: `due`, `skip`, `start`, `done`, `failed`, `retry`, `timeout`, `missed`, `escalated`
  > - @req FR:$ledger-event
- **FR:ledger.state** (P1): Scheduler MUST keep for each schedule the first tick, last tick, paused flag, and count of failures in a row
- **FR:ledger.no-content** (P1): Scheduler MUST NOT write run output or tokens to the ledger

### FR:cli: Schedule Commands

Developer needs to see and control schedules from the CLI, so that nothing runs unseen.

- **FR:cli.@cli** (P1): Interface: `catalyst schedule <list|status|explain|run|pause|resume|tick|install|uninstall|doctor> [id]`
- **FR:cli.list** (P1): `list` MUST print the ID, scope, next run time, last status, and warnings of each schedule
- **FR:cli.status** (P2): `status <id>` MUST print the state and last run of the schedule
- **FR:cli.explain** (P1): `explain <id>` MUST print why the latest run times ran, were skipped, or did not run
  - **FR:cli.explain.log** (P2): `explain <id>` MUST print the path of the failure log when one exists
- **FR:cli.run** (P2): `run <id>` MUST start the schedule now with no check, using the identifier `{id}@manual-{time}`
  - **FR:cli.run.stop** (P2): `run <id>` MUST NOT start while a `STOP` file exists
- **FR:cli.pause** (P1): `pause [id]` MUST set the paused flag
  - **FR:cli.pause.resume** (P1): `resume [id]` MUST clear the paused flag
  - **FR:cli.pause.all** (P2): `--all` MUST apply to every schedule
- **FR:cli.json** (P3): Commands MUST print JSON when the global `--json` flag is set
  > - @req FR:cli-engine/cli.global
- **FR:cli.scope** (P2): Commands MUST fail with an `InvalidInput` error with the scope keys when an ID exists in many scopes
  - **FR:cli.scope.pick** (P2): `--scope <key>` MUST pick one scope when an ID exists in several
- **FR:cli.unknown** (P2): Commands MUST fail with an `InvalidInput` error that names an unknown schedule ID
  > - @req FR:cli-engine/errors.InvalidInput

### FR:install: OS Heartbeat

Developer needs one approved OS entry that calls `tick` every five minutes, so that no schedule needs its own OS entry.

- **FR:install.@cli** (P1): Interface: `catalyst schedule install [--yes]`, `uninstall [--all]`, `doctor`
- **FR:install.approval** (P1): `install` MUST print the OS entry and install it only after the user answers yes or passes `--yes`
  - **FR:install.approval.no-tty** (P1): `install` MUST install nothing and exit 2 when it has no terminal and no `--yes`
- **FR:install.entry** (P1): `install` MUST install one entry that runs `catalyst schedule tick` every five minutes
  - **FR:install.entry.macos** (P1): On macOS the entry MUST be a launchd user agent with `StartInterval` 300
  - **FR:install.entry.linux** (P1): On Linux the entry MUST be one user crontab line
  - **FR:install.entry.windows** (P1): On Windows the entry MUST be a Task Scheduler task that starts when available
- **FR:install.register** (P1): `install` MUST register the current checkout
- **FR:install.idempotent** (P2): `install` MUST leave an identical existing entry unchanged
- **FR:install.uninstall** (P1): `uninstall` MUST unregister the current checkout and remove the OS entry when no checkout stays registered
  - **FR:install.uninstall.all** (P2): `uninstall --all` MUST remove the OS entry and every registration
- **FR:install.doctor** (P2): `doctor` MUST report the OS entry, env file mode, state folder access, and tick age
  - **FR:install.doctor.stale** (P2): `doctor` MUST flag a tick older than fifteen minutes
### Non-functional Requirements

- **NFR:idle-cost** (P1): A tick with nothing to run MUST finish in under 1 second and make no network call
- **NFR:portable** (P1): Core modules MUST import nothing from outside `src/scheduling/` except Node built-ins and `js-yaml`

## Data Model

- **FR:$schedule** (P1): **`Schedule`** — One declared job.
  - `id` (string) — Kebab-case; equals the file name
  - `description` (string?)
  - `enabled` (boolean) — Default true
  - `tz` (string?) — IANA zone; default machine zone
  - `on` (Trigger[]) — One or more
    - Trigger: `{ cron: string }`, `{ every: string }`, or `{ at: string }` (ISO 8601 with offset)
  - `gate` (Check?) — Free check before a run. `{ script: string, timeout?: string }` or `{ playbook: string, timeout?: string }`
  - `run` (Run) — `{ playbook: string, inputs?: map, ai?: boolean, cwd?: string }`
    - `cwd` applies to user scope only
  - `catch-up` (string) — What to do with missed run times. Allowed: none, latest, all. Default: latest.
  - `max-age` (string) — Oldest missed run time to catch up. Default 6h
  - `timeout` (string) — Default 1h
  - `retry` (Retry) — `{ max: number, backoff: string, on: string[] }`
    - Default: max 2, backoff 5m, on error and timeout.
    - `on` Allowed: error, timeout.
  - `host` (string?) — Run only on this machine
  - `env` (string[]?) — Variable names only

- **FR:$ledger-event** (P1): **`LedgerEvent`** — One line of `runs.jsonl`.
  - `t` (string) — ISO 8601 time
  - `schedule` (string) — Schedule ID
  - `type` (string)
    - Allowed: due, skip, start, done, failed, retry, timeout, missed, escalated
  - `key` (string) — `{id}@{run time}`
  - `reason` (string?) — Check reason or failure cause, no content
  - `attempt` (number?) — 1-based

## Architecture Constraints

- Core logic runs behind ports for clock, storage, process start, and host checks, so a host other than Catalyst can supply them (@req NFR:portable)
- No repo schedule file can create an OS entry; only `install` does

## External Dependencies

- `launchctl`, `crontab`, and PowerShell scheduled-task cmdlets: the OS schedulers `install` configures
