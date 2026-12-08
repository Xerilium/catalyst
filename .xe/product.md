# Product Vision

## Purpose

AI writes code without knowing what the project already decided, so the code it writes is unreliable, does not scale, and leaks security holes. Catalyst gives AI that context. Playbooks and templates carry a project's specs, decisions, and conventions into every AI session, so an agent can build features on its own and the result holds up on a service with millions of users a month.

## Product Strategy

Phased implementation priorities guide feature development sequencing and trade-off decisions:

1. Prove the concept works (POC)
2. Perfect the user experience (Mainstream)
3. Deliver breakthrough capability (Innovation)
4. Build extensible foundation (Platform)
5. Enterprise readiness (Enterprise)
6. Scale to broader markets (Scale)

## Design Principles

- **Collaborative: Work with the team, as a team**
  > Catalyst operates within GitHub issues and PRs as a team member, not a tool. Contributions should feel natural in tone, timely, and contextual, as if written by a human with deep understanding. Human-AI collaboration should be seamless.

- **Transparent: Work in the open**
  > Catalyst thinks and acts in the open. All work is traceable by default and reversible by design. Every input, output, decision, and action must be visible, inspectable, and auditable.

- **Autonomous: Act independently, own the outcome**
  > Catalyst takes initiative to make informed decisions and perform safe, reversible actions based on context. Catalyst doesn't wait for step-by-step instructions or pause for questions and clarifications within predefined guardrails and risk thresholds. Catalyst declares intent, provides rationale, and moves forward, leaving final, course-correcting decisions to reviewers.

- **Accountable: Enforce strategic coherence**
  > Catalyst proactively seeks oversight and approval at predetermined human checkpoints. Catalyst never hides logic or bypasses control. Humans define the guardrails, configure risk thresholds, and can opt in, opt out, or override AI autonomy at every stage.

## Personas

- **Developer**: A software developer using Catalyst to build features with AI assistance, operating within AI coding agents (Claude Code, Cursor, GitHub Copilot, Codex).
- **Project Maintainer**: A technical lead responsible for project configuration, blueprint creation, and feature prioritization.
- **AI Agent**: An autonomous AI system (Claude Code, GitHub Copilot) executing playbooks, generating specifications, and implementing features within Catalyst's guardrails.
- **Playbook Engine**: The Catalyst runtime that parses and executes YAML playbook definitions, managing workflow state and action dispatch.

## Scenarios

### FR:context-engineering: Context Engineering Foundation

AI Agent needs centralized, structured project context in `.xe/` (product, architecture, engineering, process) so that every workflow run has complete context without repeated clarification.

### FR:spec-driven: Spec-Driven Development

Developer needs markdown-based specifications and playbooks so that workflows are consistent, reproducible, and reviewable across features, agents, and projects.

### FR:checkpoints: Human Checkpoint Integration

Project Maintainer needs approval gates at key milestones (spec, plan, implementation, review) so that AI hallucinations are caught early without sacrificing development velocity.

### FR:multi-agent: Multi-Agent Support

Developer needs Catalyst available as a plugin in any plugin-capable AI coding agent (Claude Code, GitHub Copilot, Cursor, Codex, and others) so that teams can adopt the framework without changing their AI tooling.

### FR:issue-driven: Issue-Driven Workflows

Project Maintainer needs GitHub issues to drive project initialization, blueprint build-out, and feature tracking so that all work is traceable and resumable from the issue tracker.

### FR:playbook-system: Reusable Playbook System

Playbook Engine needs structured workflow definitions with inputs, outputs, and execution steps so that every project runs the same logic without reinventing process.

### FR:templates: Template Library

Developer needs standardized markdown templates for specs, plans, tasks, and rollout orchestration so that artifacts are consistent across features and contributors.

### FR:enterprise-quality: Enterprise-Scale Quality

Project Maintainer needs Catalyst to produce code that meets reliability, security, and scalability bars for projects serving millions of monthly active users so that the framework is viable for production workloads, not just prototypes.

### FR:progressive-rollout: Progressive Feature Implementation

Project Maintainer needs blueprint-based rollout guides so that large programs of work ship feature-by-feature with human oversight instead of as one monolithic change.

## Customer Journey

See [customer-journey.md](customer-journey.md) for the product-level workflows showing actor interactions and checkpoints through initialization, blueprint build-out, and feature development.

## Team

Roles are for humans. AI agents are listed separately.

**Roles:**

- **Product Manager**: @flanakin
- **Architect**: @flanakin
- **Engineer**: @flanakin

**AI Reviewers:**

- Claude Code
- GitHub Copilot

## AI Agents

Catalyst ships these agents. Humans own the roles. AI agents fill the work of roles.

- **Architect** (`catalyst:architect`): Owns system structure, technology choices, quality attributes, and technical design decisions.
- **Content Strategist** (`catalyst:content-strategist`): Owns product copy, content standards, voice and tone, and glossary.
- **Creative Director** (`catalyst:creative-director`): Owns brand, visual design, UX, and creative direction.
- **Engineer** (`catalyst:engineer`): Builds, tests, and fixes code to the feature spec and architecture.
- **Product Manager** (`catalyst:product-manager`): Owns vision, scope, priority, and feature specs. Accepts results.
