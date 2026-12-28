---
id: ai-autonomy
title: AI Autonomy
description: Shared limits on what AI agents decide on their own, starting with when to escalate to a human.
dependencies: []
traceability:
  code: disable
---

<!-- markdownlint-disable single-title -->

# Feature: AI Autonomy

## Purpose

Keep autonomous AI work inside what a human has approved. Defines the shared limits once so every agent and playbook applies the same ones.

## Scenarios

### FR:escalate: Escalate decisions

AI Agent needs to know which decisions it must hand to a human so that autonomous work never changes direction, quality, or exposure without approval.

- **FR:escalate.decision** (P1): AI Agent MUST escalate a scope change or design fork instead of guessing
  - **FR:escalate.decision.scope-creep** (P2): AI Agent MUST escalate once a review keeps widening a partly done set of changes instead of absorbing each batch
  - **FR:escalate.decision.customer** (P1): AI Agent MUST escalate a change that affects customers or system reliability
  - **FR:escalate.decision.interface** (P1): AI Agent MUST escalate a change to a user interface, user experience, or external interface (API, CLI, or MCP)
  - **FR:escalate.decision.risk** (P1): AI Agent MUST escalate a change to security or legal posture
  - **FR:escalate.decision.intent** (P1): AI Agent MUST escalate a change that goes against the intent or scope of the PR or the repo
  - **FR:escalate.decision.quality** (P1): AI Agent MUST escalate a change that affects performance, reliability, usability, or overall quality
  - Rationale: This is the one definition of an escalation. Features, agents, and playbooks link here and never restate it.

## Data Model

None

## Architecture Constraints

None

## External Dependencies

None
