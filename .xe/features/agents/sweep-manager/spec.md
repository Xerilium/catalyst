---
id: agents/sweep-manager
title: Sweep Manager Agent
description: Agent that runs the pull request sweep cycle by dispatching workers and escalating only blockers.
dependencies:
  - agents/architect
  - agents/content-strategist
  - agents/creative-director
  - agents/engineer
  - agents/product-manager
  - ai-autonomy
  - ai-plugin
  - config-settings
  - pull-request-workflow
---

<!-- markdownlint-disable single-title -->

# Feature: Sweep Manager Agent

## Purpose

Give projects one orchestrator that keeps every open pull request moving, so work is reviewed and updated without the developer driving each sweep. Covers the agent role, worker dispatch, polling, and escalation; does not cover the sweep cycle or the work on any one pull request.

## Scenarios

### FR:agent: Sweep Manager

Developer needs a sweep manager to run the sweep across their pull requests so that every pull request that needs work has a worker, and only real blockers reach the developer.

- **FR:agent.@ai-agent** (P2): Interface: `sweep-manager` agent in the Catalyst plugin
  > - @req FR:ai-plugin/agents.@ai-agent
- **FR:agent.orchestrate** (P1): Sweep manager MUST delegate all pull request work to workers
- **FR:agent.workers** (P1): Sweep manager MUST dispatch each pull request's work to the worker agent that owns that kind of work
  - **FR:agent.workers.map** (P1): Sweep manager MUST map work to a worker: code, tests, and fixes to `engineer`; scope, priority, and feature specs to `product-manager`; architecture to `architect`; design and UX to `creative-director`; copy to `content-strategist`
    > - @req FR:agents/engineer/agent.@ai-agent
    > - @req FR:agents/product-manager/agent.@ai-agent
    > - @req FR:agents/architect/agent.@ai-agent
    > - @req FR:agents/creative-director/agent.@ai-agent
    > - @req FR:agents/content-strategist/agent.@ai-agent
  - **FR:agent.workers.cap** (P2): Sweep manager MUST run at most `pullRequests.sweep.maxWorkers` workers at once
    > - @req FR:config-settings/$config-sweep
  - **FR:agent.workers.order** (P2): Sweep manager MUST dispatch workers in the order the sweep defines, unless a human or a human delegate directs otherwise
    > - @req FR:pull-request-workflow/sweep.survey.order
- **FR:agent.poll** (P1): Sweep manager MUST poll for new activity without AI, so an idle poll uses no tokens
  - **FR:agent.poll.backoff** (P2): Sweep manager MUST back off after 3 polls with no activity: 15m, 30m, 1h, 4h, 12h, 1d, 3d, 7d, then stop
    - Rationale: About 5 weeks of no activity ends polling, and idle repos cost nothing.
- **FR:agent.control** (P2): Sweep manager MUST take its cycle, worker rules, and pull request actions from a skill or playbook, not from its own definition
  - Rationale: The agent definition says who the agent is. A playbook says what it does, and a Reactor session can run it across repos.
- **FR:agent.escalate** (P1): Sweep manager MUST escalate to the developer only for a blocker
  - **FR:agent.escalate.blockers** (P1): Sweep manager MUST treat as blockers a worker blocked on a permission prompt, a hard failure, and any decision AI autonomy requires escalating
    > - @req FR:ai-autonomy/escalate.decision
  - **FR:agent.escalate.ask** (P2): Sweep manager MUST give each escalation as a link and the exact action
- **FR:agent.output** (P2): Output: one line of new, sweeping, and uncovered counts, or nothing when all are zero

## Data Model

None

## Architecture Constraints

None

## External Dependencies

None
