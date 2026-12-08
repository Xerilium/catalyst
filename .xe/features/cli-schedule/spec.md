---
id: cli-schedule
title: CLI Schedule
description: CLI commands to see and control scheduled playbooks.
dependencies:
  - cli-engine
  - playbook-triggers
---

<!-- markdownlint-disable single-title -->

# Feature: CLI Schedule

## Purpose

Show and control scheduled playbooks from the command line, so that nothing runs unseen.

## Scenarios

### FR:schedule: Schedule Commands

Developer needs to see and control schedules from the CLI, so that nothing runs unseen.

- **FR:schedule.@cli** (P1): Interface: `catalyst schedule <list|status|explain|run|pause|resume|uninstall|doctor> [id]`
  > - @req FR:cli-engine/cli.entry
- **FR:schedule.list** (P1): `list` MUST print the ID, scope, next run time, last status, and warnings of each schedule
- **FR:schedule.status** (P2): `status <id>` MUST print the state and last run of the schedule
- **FR:schedule.explain** (P1): `explain <id>` MUST print why the latest run times ran, were skipped, or did not run
  - **FR:schedule.explain.log** (P2): `explain <id>` MUST print the path of the failure log when one exists
- **FR:schedule.run** (P2): `run <id>` MUST start the schedule now with no check, using the identifier `{id}@manual-{time}`
  - **FR:schedule.run.stop** (P2): `run <id>` MUST NOT start while a `STOP` file exists
- **FR:schedule.pause** (P1): `pause [id]` MUST set the paused flag
  - **FR:schedule.pause.resume** (P1): `resume [id]` MUST clear the paused flag
  - **FR:schedule.pause.all** (P2): `--all` MUST apply to every schedule
- **FR:schedule.uninstall** (P1): `uninstall [--all]` MUST remove the current checkout from the OS entry, or every checkout with `--all`
  > - @req FR:playbook-triggers/install.uninstall
- **FR:schedule.doctor** (P2): `doctor` MUST print the OS entry, env file mode, state folder access, and tick age
  > - @req FR:playbook-triggers/install.doctor
- **FR:schedule.json** (P3): Commands MUST print JSON when the global `--json` flag is set
  > - @req FR:cli-engine/cli.global
- **FR:schedule.scope** (P2): Commands MUST fail with an `InvalidInput` error with the scope keys when an ID exists in many scopes
  - **FR:schedule.scope.pick** (P2): `--scope <key>` MUST pick one scope when an ID exists in several
- **FR:schedule.unknown** (P2): Commands MUST fail with an `InvalidInput` error that names an unknown schedule ID
  > - @req FR:cli-engine/errors.InvalidInput

### FR:internal: Internal Commands

Developer needs the OS entry and `cli-init` to reach `playbook-triggers`, so that timed runs start and the install works. These commands are hidden from help and are not part of the public interface.

- **FR:internal.entry** (P1): CLI MUST give hidden commands that start a tick, start a run worker, and install the OS entry
  > - @req FR:playbook-triggers/tick.@internal
  - **FR:internal.entry.hidden** (P1): Help output MUST NOT list these commands
  - **FR:internal.entry.install** (P1): The install command MUST print the OS entry and install it only after the user answers yes or passes `--yes`
    - **FR:internal.entry.install.no-tty** (P1): The install command MUST install nothing and exit 2 when it has no terminal and no `--yes`

### Non-functional Requirements

None

## Data Model

None

## Architecture Constraints

- This feature holds no schedule logic. It calls `playbook-triggers`.

## External Dependencies

None
