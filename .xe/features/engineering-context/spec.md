---
id: engineering-context
title: Engineering Context Templates
description: PM/architect-owned templates for documenting architecture, engineering principles, and development processes.
dependencies:
  - context-storage
  - feature-context
traceability:
  code: disable
---

<!-- markdownlint-disable single-title -->

# Feature: Engineering Context Templates

## Purpose

Architects and engineers need a structured way to document technical architecture, engineering principles, and development processes for AI-powered development. Without token-efficient templates, engineering context documentation contains unnecessary verbosity, leading to excessive AI token consumption while reducing clarity. This feature provides token-efficient templates for essential architecture/engineering-owned context.

Explicit non-goals:

- Standards files (`.xe/standards/` — separate concern)
- Playbook templates (separate feature)
- Development process template is included but lives in `.xe/process/` directory (engineering-owned context)

## Scenarios

### FR:arch: Architecture.md Template

Architect needs a concise template for documenting technology stack and architecture patterns so that AI can make aligned technical decisions.

- **FR:arch.template** (P1): Template MUST exist at `src/resources/templates/specs/architecture.md` and follow template standard defined in `src/resources/standards/catalyst-templates.md`
  > - @req FR:context-storage/standards.catalyst-templates
  > - @req FR:context-storage/templates.framework
- **FR:arch.overview** (P2): Template MUST include Overview section with pointers to related context files
- **FR:arch.stack** (P1): Template MUST include Technology Stack section with Runtime and Development subsections
  - **FR:arch.stack.runtime** (P1): Runtime Technologies subsection MUST list services, frameworks, and libraries that ship to production
  - **FR:arch.stack.runtime.categories** (P3): Runtime subsection MUST support these categories
    - Runtime Env
    - App Platform
    - Integration & Orchestration
    - Data & Analytics
    - Media & Gaming
    - Mobile
    - AI/ML
    - Observability
  - **FR:arch.stack.dev** (P1): Development Technologies subsection MUST list tools, frameworks, and services used during development
  - **FR:arch.stack.dev.categories** (P3): Development subsection MUST support categories: Languages, Dev Env, AI Coding, Test Framework, DevOps Automation, Distribution, Observability
- **FR:arch.structure** (P1): Template MUST include Repository Structure section
  - **FR:arch.structure.tree** (P2): Structure MUST show directory tree with source code, config, scripts, docs
  - **FR:arch.structure.comments** (P2): Structure MUST include inline comments explaining each directory
  - **FR:arch.structure.exclude** (P2): Structure MUST exclude build artifacts, dependencies, and VCS folders
  - **FR:arch.structure.simple** (P3): Simple apps SHOULD use root source folder only
  - **FR:arch.structure.complex** (P3): Complex apps SHOULD include component/layer folders
- **FR:arch.patterns** (P2): Template MUST include Technical Architecture Patterns section for documenting recurring implementation patterns
  - **FR:arch.patterns.bar** (P2): Section instructions MUST require a pattern to both recur and be required reading to re-implement correctly and consistently
  - **FR:arch.patterns.redirect** (P2): Section instructions MUST route decisions by kind
    - One-time decisions go to the design decisions file
    - Feature-specific behavior goes to that feature spec
    - Deployment and environment details go to their own section
  - **FR:arch.patterns.scope** (P3): Section instructions MUST tell authors to state where each pattern applies
  - **FR:arch.patterns.examples** (P3): Section instructions MUST include one qualifying and one disqualifying example
  - **FR:arch.patterns.volume** (P3): Section instructions MUST state that few or no patterns is the expected outcome
- **FR:arch.location** (P1): Rendered architecture files MUST be stored at `.xe/architecture.md`
  > - @req FR:context-storage/storage.project

### FR:eng: Engineering.md Template

Engineer needs a template for engineering principles that AI can consume without excessive token overhead so that implementation follows consistent standards.

- **FR:eng.template** (P1): Template MUST exist at `src/resources/templates/specs/engineering.md` and follow template standard defined in `src/resources/standards/catalyst-templates.md`
  > - @req FR:context-storage/standards.catalyst-templates
  > - @req FR:context-storage/templates.framework
- **FR:eng.principles** (P1): Template MUST include Core Principles section with actionable engineering guidelines
  - **FR:eng.principles.plain-language** (P2): Principles MUST include Plain Language
    - **FR:eng.principles.plain-language.ste** (P2): Plain Language principle MUST name Simplified Technical English (ASD-STE100) as the writing standard
    - **FR:eng.principles.plain-language.length** (P2): Plain Language principle MUST stay under 300 characters
  - **FR:eng.principles.boy-scout** (P2): Principles MUST include Boy Scout Rule
  - **FR:eng.principles.convention** (P2): Principles MUST include Convention over Configuration
  - **FR:eng.principles.kiss** (P2): Principles MUST include KISS
  - **FR:eng.principles.yagni** (P2): Principles MUST include YAGNI
  - **FR:eng.principles.soc** (P2): Principles MUST include Separation of Concerns
  - **FR:eng.principles.srp** (P2): Principles MUST include Single Responsibility
  - **FR:eng.principles.ocp** (P2): Principles MUST include Open/Closed
  - **FR:eng.principles.dip** (P2): Principles MUST include Dependency Inversion
  - **FR:eng.principles.pola** (P2): Principles MUST include Principle of Least Astonishment
  - **FR:eng.principles.dry** (P2): Principles MUST include DRY
  - **FR:eng.principles.fail-fast** (P2): Principles MUST include Fail Fast
  - **FR:eng.principles.testability** (P2): Principles MUST include Design for Testability
  - **FR:eng.principles.deterministic** (P2): Principles MUST include Deterministic Processing
- **FR:eng.standards** (P2): Template MUST include Technical Standards section with pointers to standards directory and development process
- **FR:eng.quality** (P1): Template MUST include Quality section under Technical Standards
  - **FR:eng.quality.priority** (P1): Quality section MUST define priority classifications (P1-P5) with semantic descriptions for AI to apply when classifying requirements
  - **FR:eng.quality.priority.defaults** (P2): Priority classifications MUST default as follows
    - P1 (Critical): security, data integrity, core functionality
    - P2 (Important): error handling, key features, integration points
    - P3 (Standard): regular functionality, validation, formatting
    - P4 (Minor): performance, optimizations, tooling, automation
    - P5 (Informational): documentation, process
  - **FR:eng.quality.threshold** (P2): Quality section MUST define priority threshold defaulting to P3 (meaning P1-P3 are required)
  - **FR:eng.quality.traceability** (P2): Quality section MUST define requirements traceability percentage target under priority threshold, defaulting to 100%
  - **FR:eng.quality.code-coverage** (P2): Quality section MUST define code coverage percentage target under priority threshold, defaulting to 90%
- **FR:eng.location** (P1): Rendered engineering principles files MUST be stored at `.xe/engineering.md`
  > - @req FR:context-storage/storage.project

### FR:dev: Development.md Template

Engineer needs a development process template defining workflow phases and quality gates so that AI agents follow consistent development processes.

- **FR:dev.template** (P1): Template MUST exist at `src/resources/templates/process/development.md` and follow template standard defined in `src/resources/standards/catalyst-templates.md`
  > - @req FR:context-storage/standards.catalyst-templates
- **FR:dev.sections** (P1): Template MUST include these sections
  - **FR:dev.sections.workflow** (P1): Workflow phases, human checkpoints, and quality gates
  - **FR:dev.sections.feature-docs** (P2): Feature Documentation section that lists both `spec.md` and `design-decisions.md` as files in each feature folder
- **FR:dev.rollout-lifecycle** (P2): Template MUST say to commit rollout files while work is pending (not only validation) and delete them when work is complete
- **FR:dev.output** (P1): Output: `.xe/process/development.md`
  > - @req FR:feature-context/rollout.@file

### Non-functional Requirements

- **NFR:cost.token-efficiency** (P3): All templates MUST be token-optimized with concise instructions
- **NFR:reliability.syntax** (P3): Templates MUST use standard markdown syntax for maximum compatibility
- **NFR:reliability.structure** (P3): Templates MUST be structured consistently (instruction blocks, placeholders, clear hierarchy)

## Data Model

None

## Architecture Constraints

None

## External Dependencies

None
