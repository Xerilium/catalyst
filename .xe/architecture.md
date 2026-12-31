# System Architecture for Catalyst

## Overview

Catalyst's technology choices, structure, and integration patterns. Each feature spec in `.xe/features` carries its own requirements.

For engineering principles and standards, see [`.xe/engineering.md`](engineering.md).

For the development process, see [`.xe/process/development.md`](process/development.md).

## Technology Stack

### Runtime Technologies

| Aspect           | Details                                            |
| ---------------- | -------------------------------------------------- |
| Runtime Env      | Node.js                                            |
| Data & Analytics | Markdown files for context, JSON for configuration |

### Development Technologies

| Aspect            | Details                     |
| ----------------- | --------------------------- |
| Languages         | TypeScript                  |
| Dev Env           | GitHub, VS Code             |
| AI Coding         | Claude Code, GitHub Copilot |
| Test Framework    | Jest with ts-jest; Vitest, jsdom, and Playwright in `apps/` and `packages/` |
| DevOps Automation | NPM scripts, GitHub Actions |
| Distribution      | NPM, AI agent plugins       |

## Repository Structure

```text
# Source/deployed separation with npm package distribution

catalyst/
├── .claude/                 # Claude Code settings; self-hosted plugin (skills/catalyst/, generated)
├── .github/                 # GitHub integration (CI/CD workflows, Copilot prompts)
├── apps/                    # Apps in the pnpm workspace (reactor)
├── packages/                # Shared libraries of the apps (queue, ui)
├── .xe/                     # Project context
│   ├── features/            # Feature specifications
│   ├── rollouts/            # Active rollout orchestration plans
│   └── process/             # Development workflow docs
├── docs/                    # GitHub Pages for end user docs
├── docs-wiki/               # Project wiki for internal docs (flat list of md files)
├── scripts/                 # Build-time scripts (code generation, validation)
├── src/
│   ├── ai/                  # AI provider abstraction and plugin bootstrap
│   │   ├── plugin/          # Bootstrap that ships in the npm package; the plugin hook and skills run it (Node.js built-ins only)
│   │   └── providers/       # Provider implementations (Claude, Gemini, etc.)
│   ├── core/                # Shared core utilities (errors)
│   ├── playbooks/           # Playbook engine
│   │   ├── actions/         # Action implementations
│   │   ├── engine/          # Engine runtime
│   │   ├── registry/        # Action/playbook catalogs
│   │   └── types/           # Type definitions
│   ├── resources/           # Static resources (deployed)
│   │   ├── ai-plugin/       # Skill templates (all platforms) and Claude-only hooks (claude-hooks/)
│   │   ├── playbooks/       # YAML playbook definitions
│   │   └── templates/       # Markdown templates
│   └── traceability/        # Requirement traceability engine
└── tests/                   # Jest test suites (unit and integration)
```

## Technical Architecture Patterns

### Build and Distribution Pipeline

Catalyst uses a TypeScript build pipeline with source/deployed separation. Source code in `src/` is compiled to `dist/` and published to npm. The build also generates the AI plugin into the package: a Claude Code plugin at the package root and an Agent Plugins 1.0 package at `agent-plugin/`. Consumer projects pin the npm package in their own `package.json`; each developer installs the plugin once in their AI tool.

### AI Plugin Architecture

AI platforms invoke Catalyst through plugin skills: AI platform → plugin skill → playbook → playbook engine → template system. Skills are generated from templates in `src/resources/ai-plugin/skills/` and point at playbooks in the project's `node_modules/@xerilium/catalyst/`, so behavior follows the repo-pinned package, not the plugin. Each skill first runs a zero-dependency bootstrap that installs the package if missing and fails when it's older than the plugin's declared minimum.

Packages (generated at build time):

- `@xerilium/catalyst` (`dist/`), the only package: the CLI (launchers in `launchers/`, never a top-level `bin/`), the Claude Code plugin (`.claude-plugin/`, `skills/`), and the portable Agent Plugins payload at `agent-plugin/` (skills prefixed `catalyst-`). The `xerilium` marketplace in `xerilium/ai-plugins` sources it

### File-Based Context Architecture

Project state lives in markdown files under `.xe/`. Git versions them, people read them, and AI loads them without parsing anything. Context nests two levels: project (product.md, engineering.md, architecture.md) and feature (features/{feature-id}/\*). Everything works offline and depends on nothing outside the repo.

### Kitchen-Sink Validation Pattern

The kitchen-sink playbook (`src/resources/cli-commands/kitchen-sink.yaml`) is both the demo and the end-to-end test for the playbook engine. It runs every registered action type inside one narrative. Add or change an action and you MUST add it to the kitchen-sink; `tests/e2e/kitchen-sink.test.ts` fails when an action in the catalog has no demonstration. Running the actions together catches what unit tests miss: broken dispatch, template resolution regressions, and state leaking between actions. The `playbook-demo` spec holds the requirements.

### Playbook Documentation Architecture

The playbook-documentation feature holds the public docs for every playbook action. Keeping them in one place stops the same text appearing in several action features, keeps the dependency graph acyclic, and gives playbook authors one thing to read. Internal design notes stay in each feature's own `architecture.md`. The playbook-documentation spec covers the rest.

### Markdown Validation and Traceability

Markdown specs (templates, action files, standards) carry rules that AI applies while it runs. A rule about how AI behaves has no artifact to inspect, so the test checks that the rule appears in the markdown file that enforces it. Put each rule in the fewest files that need it. Tests use `toMatch` against file content and fail when the rule goes missing. Two kinds of check, two targets: mechanical rules (heading present, format compliance) test the artifact; behavioral rules (how AI writes or reads at a workflow stage) test the markdown file that loads at that stage.

### Agent Rules Single Source

Agent instruction files are derived, not authored. Each project holds exactly one editable source of rules (`.xe/standards/agent-rules.md`), and Catalyst syncs it into each AI platform's instruction file inside a delimited managed block. Edit the source, never the generated files. Target files carry rule content directly rather than pointing at `.xe/` files, except where a platform's own import mechanism resolves the reference at load time (for example `@AGENTS.md` in `CLAUDE.md`). Sync logic is a YAML playbook composed of broadly useful native actions, not a code CLI. The `init-agents` spec holds the requirements.

### Prefer Active Execution Over Implicit Reference

Do not point at rules for later use when you can make the agent run them now. Agents skip "Follow @standards/{topic}.md". Write "Execute @actions/{action}.md to {intent}" instead. `Execute @action.md` forces a read, so the rules land in working memory at the moment they apply. The trailing `to {intent}` makes the agent state what it wants before it composes the call. Together they close the recall gap that sinks passive standards.

This is a call-site convention, not a file type. The invoked file is an ordinary action with inputs, side effects, and outputs. Only the calling pattern differs, and it buys rule adherence for the cost of one extra Read.

Multi-line input uses `Execute @actions/{file}.md to {intent}:` with an indented list under it; the indentation marks where the input ends. If agents start missing that boundary, switch to explicit delimiters: `Execute @actions/{file}.md to {intent}, with: {{ {multi-line-payload} }}`. Use the single-line form whenever the intent fits on one line.

Use this when many call sites share a convention and citing a standard has already failed to make agents follow it.

### Reactor

Reactor is the owner's desktop app for the PR board. It lives in `apps/reactor`. Its shared libraries live in `packages/` (`queue` for the rules, `ui` for the pages). The specs sit in `.xe/features/reactor/`, one feature per page or service, and the CLI commands it drives are `cli-*` features.

**Catalyst CLI boundary.** The Catalyst CLI works on one repo, so Reactor does not read GitHub through it. Reactor's GitHub connection reads every repo the owner touches, account-wide, with the owner's own sign-in. Reactor acts through the CLI: each saved action runs `catalyst` in the PR's own repo checkout, through the playbooks that hold the quality gates. Reactor is a UI over per-repo Catalyst CLI work. It shows PR automation as a business process on top of playbooks: review, report, approve, and sweep, each gated.

**Workspace.** Apps live in `apps/{name}` and shared libraries in `packages/{name}`. The pnpm workspace of `apps/*` and `packages/*` sits at the repo root and stays out of the root npm install, build, lint, and test runs. `.pnpmfile.cjs` links unpublished Genesis packages from the checkout named by `GENESIS_DIR`, or `~/dev/genesis.worktrees/release` when it is unset. The install fails with a message naming `GENESIS_DIR` when that folder has no `packages/core`.

**Libraries.** Rules are pure functions of their inputs, and the reader takes `fetch` as an input. Each package reaches Genesis only through one adapter file (`src/genesis.ts` or `src/genesis.tsx`), which exports only the config, logging, error, i18n, design, and Fluent UI pieces the package uses. Reactor builds on Genesis: `values.css` and the `--gen-` values, the `genesis-light` and `genesis-dark` themes through `ThemeRegion`, Fluent UI controls, and `genesis-core` for config, errors, and i18n. Genesis ships no list components yet, so `packages/ui` composes the list row from Fluent UI and `--gen-` values in the adapter. When Genesis ships a row, the adapter re-exports it and nothing else changes. Package source takes every UI word from one string table in one locale, and the app registers that table as the English catalog.

**Host and shell.** A loopback host holds the GitHub token and serves the pages. The shell shows one locked-down window. The host writes to GitHub on the owner's click, and in a short list of automatic steps (WIP label, check rerun, context comment, thread resolve, run result comment, follow-up issue, bot rebase). `FR:private.write.allow` in `reactor/queue-feed` is the full list. The host writer never merges; a merge runs through the Catalyst CLI. The installer is the customer path, and a checkout run is a developer tool.
