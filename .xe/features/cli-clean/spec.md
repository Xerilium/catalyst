---
id: cli-clean
title: CLI Clean
description: Deterministic, dry-run-first cleanup of stale git clones, worktrees, branches, and sessions under a folder.
dependencies:
  - cli-engine
  - playbook-definition
---

<!-- markdownlint-disable single-title -->

# Feature: CLI Clean

## Purpose

Give developers running many parallel AI sessions a safe, repeatable way to find and reclaim stale clones, worktrees, branches, and sessions without spending AI tokens on deterministic work. Nothing is removed, archived, or moved without explicit opt-in.

## Scenarios

### FR:inventory: Workspace Inventory

Developer needs a read-only inventory of every clone and worktree under a root folder so that cleanup candidates can be reviewed before anything is removed.

- **FR:inventory.@cli** (P1): Interface: `catalyst clean --root <dir> [--repos <filter>] [--out <csv>] [--apply [--yes]]`
  > - @req FR:cli-engine/cli.entry
- **FR:inventory.@playbook** (P2): Interface: playbook `clean-workspace`
  > - @req FR:playbook-definition/types.playbook.interface
- **FR:inventory.input** (P2):
  - Root folder (string) — required; folder containing git clones and worktrees
  - Repo filter (string) — optional; only repos whose slug contains this text
  - Output path (string) — optional; default `.xe/runs/clean-inventory.csv`
  - Apply (boolean) — optional; default false
  - Yes (boolean) — optional; default false; skips the confirmation prompt
- **FR:inventory.read-only** (P1): CLI MUST NOT modify, remove, archive, or move any file, branch, worktree, or session other than the output CSV, unless `apply` is true (see FR:apply)
- **FR:inventory.discover** (P1): CLI MUST list every primary clone and linked worktree under the root, one row each
- **FR:inventory.git-state** (P1): CLI MUST record per row its repo, branch, folder, uncommitted count, unpushed count, and last commit date
- **FR:inventory.pr-state** (P2): CLI SHOULD record PR number and state (OPEN, MERGED, CLOSED, none) per branch via `gh`
- **FR:inventory.degraded** (P2): CLI MUST continue with blank PR state and a warning when `gh` is missing or unauthenticated
- **FR:inventory.output** (P1): CSV with header `repo,primary,type,branch,folder,pr,pr_state,uncommitted,unpushed,last_commit,remove_candidate`

### FR:report: Phase-B Removal Report

Developer needs a dry-run table of worktrees safe to remove so that disk can be reclaimed after human review.

- **FR:report.input** (P2): Inventory rows (@req FR:$inventory-row)
- **FR:report.safe-candidate** (P1): CLI MUST mark a worktree a candidate only when its PR state is MERGED or CLOSED
  - **FR:report.safe-candidate.clean** (P1): CLI MUST mark a worktree a candidate only when it is not primary, has no uncommitted changes, and has no unpushed commits
- **FR:report.never** (P1): CLI MUST NOT mark dirty, unpushed, open-PR, primary-clone, or unknown-state rows as candidates
- **FR:report.flagged** (P2): CLI MUST list dirty or unpushed rows separately as flagged for human or AI triage
- **FR:report.size** (P3): CLI SHOULD sum folder size of candidates
- **FR:report.output** (P1): Terse table of candidates, plus counts of candidates, flagged, and total GB

### FR:apply: Apply Removal

Developer needs the CLI to remove the reported candidate worktrees so that disk is reclaimed without manual commands.

- **FR:apply.scope** (P1): CLI MUST remove only rows classified as candidates by FR:report.safe-candidate, and only when `apply` is true
- **FR:apply.recheck** (P1): CLI MUST re-read uncommitted and unpushed state of each candidate immediately before removal and skip it when no longer clean
- **FR:apply.non-force** (P1): CLI MUST remove worktrees with non-force `git worktree remove` and MUST NOT use `--force`, so git refuses locked or dirty worktrees
- **FR:apply.in-use** (P1): CLI MUST skip a worktree that contains the current working directory
- **FR:apply.branch** (P2): CLI MUST NOT delete branches; removal leaves the worktree branch in place
- **FR:apply.prune** (P2): CLI MUST run `git worktree prune` in each affected repo after removals
- **FR:apply.confirm** (P1): CLI MUST list the candidates and require confirmation before removal unless `yes` is true
  - **FR:apply.confirm.non-interactive** (P1): CLI MUST fail without removing anything when confirmation is required and input is not interactive
- **FR:apply.continue** (P2): CLI MUST continue after a failed removal and report each removed, skipped, and failed row with its reason
- **FR:apply.primary** (P1): CLI MUST NOT remove primary clones

## Data Model

- **FR:$inventory-row** (P2): **`InventoryRow`** — One clone or worktree found under the root.
  - `repo` (string) — Repo slug
  - `primary` (boolean) — True for the primary clone
  - `type` (string) — Row kind
    - Allowed: clone, worktree
  - `branch` (string) — Checked-out branch
  - `folder` (string) — Absolute folder path
  - `pr` (string) — PR number, blank when none
  - `prState` (string) — PR state, blank when unknown
    - Allowed: OPEN, MERGED, CLOSED, none
  - `uncommitted` (number) — Count of uncommitted changes
  - `unpushed` (number) — Commits on HEAD not on any remote ref (`HEAD --not --remotes`); blank when git fails
  - `lastCommit` (string) — Last commit date

## Architecture Constraints

None.

## External Dependencies

None.
