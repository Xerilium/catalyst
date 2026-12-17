---
id: agents/sweep-manager
title: Sweep Manager Agent
description: Agent that runs the pull request sweep cycle by dispatching workers and escalating only blockers.
dependencies:
  - agents/engineer
  - ai-plugin
  - pull-request-workflow
---

<!-- markdownlint-disable single-title -->

# Feature: Sweep Manager Agent

## Purpose

Give projects one orchestrator that keeps every open pull request moving, so work is reviewed and updated without the developer driving each sweep. Covers the sweep cycle, worker dispatch, and escalation; does not cover the work on any one pull request.

## Scenarios

### FR:agent: Sweep Manager

Developer needs a sweep manager to run the sweep cycle across their pull requests so that every pull request that needs work has a worker, and only real blockers reach the developer.

- **FR:agent.@ai-agent** (P2): Interface: `sweep-manager` agent in the Catalyst plugin
  > - @req FR:ai-plugin/agents.@ai-agent
- **FR:agent.orchestrate** (P1): Sweep manager MUST delegate all pull request work to workers
- **FR:agent.cycle** (P1): Sweep manager MUST repeat the sweep cycle until the caller stops it
  - **FR:agent.cycle.find** (P1): Sweep manager MUST list the open pull requests that need action at the start of each cycle
  - **FR:agent.cycle.filter** (P2): Sweep manager MUST skip a pull request that waits on others, on CI, or on bots with no new activity
    - Rationale: A worker on a waiting pull request adds cost and no progress.
  - **FR:agent.cycle.verify** (P2): Sweep manager MUST re-read each pull request's live state before it dispatches work or asks the developer
    - Rationale: Earlier results go stale between cycles.
- **FR:agent.workers** (P1): Sweep manager MUST dispatch each pull request to a worker that is an `engineer` agent
  > - @req FR:agents/engineer/agent.@ai-agent
  - **FR:agent.workers.skill** (P1): Worker MUST run `/catalyst:pr-sweep` for a pull request the developer authored and `/catalyst:pr-review` for any other
    > - @req FR:pull-request-workflow/sweep.@ai-skill
    > - @req FR:pull-request-workflow/review.@ai-skill
  - **FR:agent.workers.cap** (P1): Sweep manager MUST run at most 3 workers at once
  - **FR:agent.workers.priority** (P2): Sweep manager MUST dispatch release blockers first, then by the caller's repo priority
  - **FR:agent.workers.retry** (P2): Sweep manager MUST retry a failed worker once
- **FR:agent.coverage** (P1): Sweep manager MUST check coverage at the end of each cycle
  - **FR:agent.coverage.rule** (P1): Sweep manager MUST give each pull request that needs action a worker or a recorded reason it waits
  - **FR:agent.coverage.gaps** (P1): Sweep manager MUST dispatch workers for uncovered pull requests and re-check until none remain
- **FR:agent.rules** (P1): Sweep manager MUST keep the worker rules for every pull request
  - **FR:agent.rules.others** (P1): Worker MUST NOT push to or reply on another author's pull request
  - **FR:agent.rules.merge** (P1): Worker MUST NOT merge a pull request itself
  - **FR:agent.rules.labels** (P1): Worker MUST NOT add the Autopilot, Ready, or review labels
- **FR:agent.escalate** (P1): Sweep manager MUST escalate to the developer only for a blocker
  - **FR:agent.escalate.blockers** (P1): Sweep manager MUST treat a developer-only decision, a worker blocked on a permission prompt, and a hard failure as blockers
  - **FR:agent.escalate.ask** (P2): Sweep manager MUST give each escalation as a link and the exact action
- **FR:agent.output** (P2): Output: one line of new, sweeping, and uncovered counts, or nothing when all are zero

## Data Model

None

## Architecture Constraints

None

## External Dependencies

None
