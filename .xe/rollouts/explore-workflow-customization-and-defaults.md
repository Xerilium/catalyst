# Explore: Workflow Customization and Built-in Defaults

## TLDR

**Architecture**

- Repos customize a command by adding a YAML file: `.xe/playbooks/hooks/{command}.{action}.yml`
- `{action}-ing` runs before the action and can block it
- `{action}-ed` runs after the action
- `{command}.yml` replaces the whole command
- Hooks run every time, need no config, and cannot loosen Catalyst rules

**Integration points**

- PR commands: `pr-sweep.certifying`, `pr-update.updated`, `pr-review.reviewed`, `pr.reconciling`
- Other commands (`init`, `blueprint`, `create`, `change`, `fix`, `explore`): one `-ing` and `-ed` pair per phase
- Built-in fixes ship in core, not as hooks: spec amend, context binding, sizing, preflight, feature kinds
- The hook engine ships in Arc 0.5. The Catalyst workflow ships in 0.6

Draft for review. No specs or code changed. File renamed from `explore-pr-workflow-customization.md`: scope now covers all workflows plus built-in defaults (repo setup, feature layout), not only PR hooks. Design (Impeccable) moved to its own explore: [236](https://github.com/Xerilium/catalyst/pull/236). Split in two and targeted at 0.6: see [Split and release target](#split-and-release-target).

**Prompted by**:

1. FinOps Hubs (FH) keeps a 660-line custom `/pr-sweep` command, and [FH 880](https://github.com/allytehq/finops-hubs/pull/880) adds another FH-only merge gate to it. Catalyst's `/catalyst:pr-sweep` ([133](https://github.com/Xerilium/catalyst/pull/133), [192](https://github.com/Xerilium/catalyst/pull/192)) is meant to replace it, but it has no way to carry repo-specific behavior. Question: How should the sweep (and the other PR workflows) support per-repo customization?
2. Roland's repo-setup feedback (Allyte marketplace repo) hits the same gap in `init`, `create`, `change`, `fix`, and `blueprint`. Question: Does one customization model cover every workflow, and what must be built-in behavior instead?
3. Review of Roland's allyte-marketplace spec PR 24: 9 flat, prefix-named feature specs that assume still-open stack decisions, and no `engineering.md`, `customer-journey.md`, `standards/`, or `process/` ever created. `init` was not run in full and the one `blueprint` was deleted. Question: What should Catalyst make the default so a repo cannot end up there?

**Sections**: Findings through Risks cover the PR slice. [Every workflow](#every-workflow) generalizes it, [Roland feedback map](#roland-feedback-map) maps his five points. [Default feature patterns](#default-feature-patterns-pit-of-success) covers item 3. Then [Phased plan](#phased-plan) and [Open questions](#open-questions-for-michael).

## Findings

### FH 880 in two lines

- Adds §5a to FH's sweep: a UI PR (`apps/portal/` beyond tests, e2e, docs) is never `Finalized` until a Playwright run of its exact head SHA in test mode passes with zero console errors
- Adds a checklist bullet that blocks `Finalized` otherwise (report `🧭 Decide`) and the matching FR in FH's `devops-review` spec; trigger was a UI PR that merged with only green CI

### Catalyst today has no repo extension point for PR workflows

- The `pr-sweep`, `pr-review`, `pr-update`, and `pr-loop` skills hardcode `@node_modules/@xerilium/catalyst/playbooks/...`; a repo cannot swap or extend the playbook
- Existing knobs cover naming and cadence only: `labels.style`, `labels.names.{id}`, and `execution-mode` in `.xe/config/catalyst.json`
- `.xe/playbooks/` is searched first, but only by the playbook engine for YAML playbooks (`FR:playbook-definition/provider.search-path`); Markdown playbooks run by reference and skip it
- Today's only override is what FH does: a project-level command that forks the whole sweep
- Every PR workflow already ends in `catalyst pr` (the reconcile script); sweep adds the `Finalized` certify step (Phase 3a) in front of it. Those are the natural seams

### Gap table: FH sweep vs Catalyst sweep

| Area                                                                      | Catalyst                                                                                         | FH                                                                                                                      | Gap                                                                                                                                                                                            |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Role routing (author, review), WIP claim, 🔒 and 🧭 rules, AUQ escalation | Yes                                                                                              | Yes                                                                                                                     | None                                                                                                                                                                                           |
| Label names (`Status: 🤖 Finalized`, `▶️ Ready`)                          | `labels.names` config                                                                            | FH names                                                                                                                | Config exists                                                                                                                                                                                  |
| `Finalized` certify conditions and SHA comment                            | Yes (`☑️ Finalized at {sha}`)                                                                    | Yes (hidden marker comment)                                                                                             | Marker text differs; reconcile reads it                                                                                                                                                        |
| **UI browser run gate (880)**                                             | No                                                                                               | Playwright, per head SHA, blocks `Finalized`                                                                            | **Custom gate, needs a certify hook**                                                                                                                                                          |
| **Hotfix pass** (`sre` agent, once per head SHA)                          | No                                                                                               | Yes                                                                                                                     | **Custom per-PR step, needs an after-pass hook**                                                                                                                                               |
| **Retitle to changelog bar** (`/commit-title`)                            | Partly: title pass (`FR:sweep.title`) in update and review                                       | Yes, authored PRs                                                                                                       | Commit-title rule is a Catalyst follow-up; FH keeps a hook only for a stricter bar                                                                                                             |
| **Reconcile and merge**                                                   | `catalyst pr` script (labels, assignees, Autopilot merge), run by sweep and by `catalyst-pr.yml` | `pnpm pr <n>` runs FH's lifecycle core; a GitHub workflow merges                                                        | Mostly closed: same job. FH can migrate (see below)                                                                                                                                            |
| Triage engine (PowerShell verdict, `rebaseNow`)                           | Inline `gh` survey, rebase if needed                                                             | Engine drives routing and rebase                                                                                        | In scope later: `pr-sweep.surveyed.yml` can supply verdicts. Not v1 because it needs a queue-changing hook                                                                                     |
| Breadcrumb, resume, 45-minute liveness kill                               | No                                                                                               | Yes: FH writes a progress note before each loop round so a dead agent resumes, and kills an agent silent for 45 minutes | Generic. Feature to add to Catalyst (follow-up), not a hook                                                                                                                                    |
| Report statuses                                                           | Five: `🧭 Decide`, `👀 Review`, `⏳ Author`, `⏳ Testing`, `✅ Ready`                            | Adds `☑️ Updated`, `☑️ Ready, pending checks`, `🔄 Working`, `🔜 Pending`, and a `🚨` failure line                      | `☑️ Ready, pending checks` is `⏳ Testing`; `☑️ Updated` is `👀 Review` or `⏳ Author`; `🔄`/`🔜` are in-run progress only. Only `🚨` (a defect the sweep could not fix) is missing: follow-up |
| Untrusted-code rule for forks                                             | Yes (confirm or read-only)                                                                       | Stricter wording, same intent                                                                                           | No change to the sweep. The hook runner must apply the same rule to every hook                                                                                                                 |

Note: Both sweeps drive Autopilot PRs the same way (certify `Finalized`, then something merges). Both now merge through the same kind of script: Catalyst `catalyst pr`, FH `pnpm pr`.

## Analysis

### Design axes

- **Extension point**: Where customization attaches: file-name hooks (before and after each action), a whole-command replace, or free-form rules text
- **Hook target**: A YAML playbook only (deterministic, engine-run, can wrap a script such as `pnpm pr` or call the AI prompt action when judgment is needed); found by file name under `.xe/playbooks/hooks/`
- **Blocking**: `-ing` hooks can stop an action (gate); `-ed` hooks only add work (step)
- **Safety**: A hook must not weaken Autopilot rules; code-owner sign-off, open threads, 🔒, and head-SHA match stay Catalyst's

### Hook design (proposed, PR slice)

Hooks are YAML playbooks found by file name. No config key, no schema. A repo adds a file; Catalyst finds it.

**Path**: `.xe/playbooks/hooks/{command}.{action}.yml`, for example `.xe/playbooks/hooks/pr-sweep.certifying.yml`

- **`{action}` has two forms**: `-ing` runs before the action and can block it; `-ed` runs after the action and can only warn. Example: `certifying` and `certified`
- **`{command}.yml` (no action)**: Replaces the whole command. It is the single exception to tighten-only (see [Risks](#risks)). Example: `.xe/playbooks/hooks/pr.yml`
- **Every run**: A matching hook runs every time its action runs. There is no cache or change check, because a hook can depend on things Catalyst cannot see. The hook decides inside its own steps (a first step that returns `skip` when it does not apply)
- **YAML only**: No Markdown hooks. A hook that needs AI judgment calls the AI prompt action from a YAML step
- **Inputs**: `pr-number`, `head-sha`, `role`, `changed-files`, `labels`, `is-cross-repository`, `execution-mode` (PR commands)
- **Result**: Outputs `result` (`pass`, `block`, `warn`, `skip`), `reason`, optional `report` line. `block` on `certifying` skips `Finalized` and the report shows `🧭 Decide` with the reason
- **Failure**: An `-ing` hook that fails, times out, or returns no result blocks. An `-ed` hook that fails warns
- **Later, if feedback asks**: Playbook hook actions that wrap a block of steps in a playbook and handle the before, after, and replace hooks for that block. v1 stays at the command level. Track as a `feedback.md` entry

Hook files are found by name, so one hook cannot serve two commands. Shared logic lives in one playbook that each hook file calls.

| File                                      | Fires                                                              | Can block | v1    |
| ----------------------------------------- | ------------------------------------------------------------------ | --------- | ----- |
| `pr-sweep.certifying.yml`                 | Sweep Phase 3a, after built-in conditions hold, before `Finalized` | Yes       | Yes   |
| `pr-sweep.certified.yml`                  | After `Finalized` is set                                           | No        | Yes   |
| `pr-update.updated.yml`                   | After an update pass, before reconcile                             | No        | Yes   |
| `pr-review.reviewed.yml`                  | After a review pass, before reconcile                              | No        | Yes   |
| `pr-update.updating.yml`                  | After claim, before the update pass                                | Yes       | Yes   |
| `pr-review.reviewing.yml`                 | After claim, before the review pass                                | Yes       | Yes   |
| `pr.reconciling.yml`, `pr.reconciled.yml` | Around `catalyst pr` (labels, assignees, Autopilot merge)          | Yes, No   | Yes   |
| `pr.yml`                                  | In place of `catalyst pr`                                          | n/a       | Yes   |
| `pr-sweep.surveyed.yml`                   | After the survey; adds, drops, or reorders queue entries           | No        | Later |

`pr-loop` fires its hooks once, not per round. A sweep fires them through the delegated pass, never twice. No merge hook: the merge requires `Finalized` at the same head SHA and `catalyst pr` does the merge, so `certifying` already gates it.

### Precedence

1. Invocation arguments (for example `no-hooks`, `skip-hook {file}`)
2. Hook files in the repo
3. Catalyst built-in behavior (no packaged hooks)

Hooks add to built-in steps and gates; they never remove or loosen them. Loosening a requirement is a config option in core, never a hook. `pr.yml` is the only replacement and transfers merge-safety ownership to the replacement.

### How FH maps

| FH custom behavior (today)                   | Mapping                                                                                                                                                 |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 880 UI browser run                           | `pr-sweep.certifying.yml`: first step skips unless changed paths match; browser run is a YAML step; the FR stays in FH                                  |
| Hotfix `sre` pass                            | `pr-update.updated.yml`: first step skips unless the PR has the `Hotfix 🔥` label; the hook keeps its own once-per-SHA marker (no cache)                |
| `/commit-title` retitle                      | Mostly built in now: the title pass (`FR:sweep.title`) fixes titles below the changelog bar. Keep a `pr-update.updating.yml` only for FH's stricter bar |
| `pnpm pr <n>` + GitHub merge gate            | Migrate to `catalyst pr` and `catalyst-pr.yml` (same job; see below). `pr.yml` stays available if FH keeps its own                                      |
| Label names and emojis                       | Existing `labels.names`                                                                                                                                 |
| Triage engine                                | `pr-sweep.surveyed.yml` (later) supplies its verdicts                                                                                                   |
| Breadcrumb, resume, liveness, extra statuses | Catalyst follow-ups, not hooks (see [Follow-ups for Catalyst](#follow-ups-for-catalyst))                                                                |

Result: FH's sweep shrinks from about 660 lines to two or three small hook files.

### Refreshed: `catalyst pr` replaces most of the reconcile gap

The earlier draft treated reconcile as a different actor. That is stale. On main, `catalyst pr <number>` ([221](https://github.com/Xerilium/catalyst/pull/221), [283](https://github.com/Xerilium/catalyst/pull/283)) is a script with no AI judgment that sets lifecycle labels and assignees from live state, then squash-merges an Autopilot PR that meets every merge gate at its head commit. The `catalyst-pr.yml` workflow runs it on every PR event, and `/catalyst:pr-sweep` runs it per PR before and after each pass. This is the same job as FH's `pnpm pr` (`FR:pr-lifecycle`: labels, assignees, `Threads resolved` check, Autopilot merge, stale `Finalized`). FH should compare its `FR:pr-lifecycle` rules to `catalyst pr` rule by rule before migrating; a lifecycle rule `catalyst pr` lacks is a Catalyst change, not a hook. If FH migrates, `pr.yml` is not needed in v1. Keep it as the generic escape hatch.

### Options

- **Option 1: Replace the whole playbook.** Let a repo shadow `sweep-pull-requests.md` (resolve `.xe/playbooks` first for Markdown too)
  - Pros: Tiny change; total control; no schema
  - Cons: It is FH's fork with a new path; drift from upstream fixes (the problem we are solving); no tighten-only guarantee
- **Option 2: File-name hooks, no config (recommended).** `.xe/playbooks/hooks/{command}.{action}.yml`, as above
  - Pros: Small surface; upstream keeps ownership of the lifecycle and safety rules; gates are testable and visible in the report; FH's custom behavior maps cleanly
  - Cons: New spec, schema, and engine-adjacent work; Markdown hook results are AI-interpreted
- **Option 3: Free-form rules file.** A `.xe/pull-requests.md` injected into the PR workflow prompts
  - Pros: Cheapest; matches how `CLAUDE.md` works
  - Cons: No conditions, order, or blocking, so a gate like 880 becomes advisory; untestable; context cost on every run

### Risks

- **Hook files from PR head**: Read hook files from the repo's default branch, never the PR head; otherwise a PR (or fork) can add a hook or edit a gate and run code with the sweeper's credentials. Side effect: a PR that edits its own gate is judged by the old gate
- **Hooks that run PR code** (browser run, tests): Inherit the sweep's fork rule (confirm, or read-only when unattended). With no config to declare it, the runner treats every hook as code-running
- **Replacing a command drops safety**: `{command}.yml` must be reported in the output so it is never silent, and the replacement owns the safety rules it replaces
- **Certification marker coupling**: Certify writes the `Finalized at {sha}` comment and reconcile reads it. A `pr.yml` replacement must keep the marker text
- **Permissions**: Skill `allowed-tools` is static, so a hook needing `pnpm` or Playwright depends on the repo's `.claude/settings.json`. The sweep's existing denial-as-gap rule covers failures; docs must say so
- **Cost**: Hooks run every time, so each hook adds a subagent and worktree on every matching action. Hooks must skip fast in their first step. Hook-owned idempotence (FH's hotfix and browser-run already key on SHA); no Catalyst cache, since a hook may depend on things Catalyst cannot see
- **Fail-open vs fail-closed**: An `-ing` hook that errors blocks, so a broken gate cannot silently pass
- **Drift and typos**: A misspelled file name never fires. `catalyst check` flags hook files whose name is not a known `{command}.{action}`

## Every workflow

### Same mechanism, more seams

PR hooks are one case of "run repo-specific steps at a phase boundary". Every Catalyst workflow already has named phases with STOP gates, so the same file-name rule applies. The phase becomes the action: `-ing` before it, `-ed` after it.

| Command                                               | Actions (`-ing` / `-ed`)                                                                           | Seams that matter                                                                              |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `init`                                                | `scoping`, `implementing`, `reviewing`                                                             | `init.implementing.yml` (repo files), `init.scoping.yml`                                       |
| `blueprint`                                           | `scoping`, `planning`, `implementing`, `reviewing`                                                 | `blueprint.planning.yml` (standards, roadmap rules)                                            |
| `create`, `change`, `fix`                             | `scoping`, `specifying`, `planning`, `implementing`, `closing` (each has its own file per command) | `create.specifying.yml`, `create.planning.yml`, `create.implemented.yml`, `create.closing.yml` |
| `explore`                                             | `scoping`, `investigating`, `reviewing`                                                            | `explore.investigating.yml`                                                                    |
| `rollout`                                             | none (dispatcher)                                                                                  | Fires the target command's hooks; no hooks of its own                                          |
| `pr-review`, `pr-update`, `pr-loop`, `pr-sweep`, `pr` | As in the PR table                                                                                 | As in Findings                                                                                 |

What the old "kinds" become: a hook that only reads files is `context` (for example `design-system.md` into `create.specifying.yml`); one that gates is an `-ing` hook; one that writes files is a scaffold step in `init.implementing.yml`. These are step patterns inside a YAML hook, not separate config kinds.

### Shared rules

| Rule                 | Behavior                                                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tighten-only         | Hooks add context, steps, and gates; never skip or loosen a built-in gate. `{command}.yml` stays the single exception                                                          |
| Where files are read | Local commands: working tree (the user's own repo). PR commands on someone else's PR: default branch only (see Risks)                                                          |
| Execution modes      | A blocking `-ing` hook under `final-review` and `autonomous` blocks and surfaces at the final review; under `interactive` it asks                                              |
| Every run            | Hooks run every time; none is cached or skipped by Catalyst                                                                                                                    |
| Inputs and results   | Same result contract (`pass`, `block`, `warn`, `skip`); local hooks also get `command`, `action`, `feature-id`, `execution-mode`, `changed-files`                              |
| Check                | `catalyst check` validates that each hook file name matches a known `{command}.{action}` and that referenced paths exist                                                       |
| Options vs hooks     | A setting that scales a built-in (sizing thresholds, standards on or off) is a core option, never a hook. Options can grow later (for example folders instead of single files) |

### What hooks are not for

Hooks carry repo-specific extras. Behavior every Catalyst user needs (amend a spec, size a feature, honor context docs) must be built in, or each repo re-solves it. Three of Roland's five points are built-in fixes; hooks only close the repo-specific tail. Catalyst does not ship packaged hooks (a11y, security, Lighthouse). Those would be options in the core, not hook files.

## Split and release target

This explore covers two deliverables that ship separately.

| Part                                  | Scope                                                                                                                                                                                                                                                        | Release |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| **A. Arc: hook functionality**        | The generic mechanism: file-name resolution (`{command}.{action}.yml`, `-ing`/`-ed`, `{command}.yml`), result contract, always-run, default-branch read, `check` rules. Lives in Arc, not in Catalyst ([357](https://github.com/Xerilium/catalyst/pull/357)) | Arc 0.5 |
| **B. Catalyst: engineering workflow** | The Catalyst commands and actions that expose hooks (PR slice first), plus the built-in fixes: spec amend, context binding, sizing, preflight, feature kinds, foundation scaffolding                                                                         | 0.6     |

Arc lands in 0.5, so part B moves to 0.6. Part B phases 1, 2, 5, and 6 (below) need no hooks and could ship before 0.6 if Michael wants them earlier; the default here is to keep them in 0.6 with the rest.

## Follow-ups for Catalyst

Not part of this explore's scope. Listed so they are tracked; none is spawned.

| Follow-up                                                                                                                                                                                                                                                            | Source thread                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `/catalyst:change pull-request-workflow`: enforce PR and commit title quality. Fix bad PR titles. Never edit a commit title after it is pushed. PR titles are partly covered already by `FR:sweep.title`; commit titles and the "never edit after push" rule are not | Thread on the `/commit-title` gap row |
| Sweep progress breadcrumb, resume after an agent dies, and a silent-agent liveness kill (see the gap table for what FH does)                                                                                                                                         | Thread on the breadcrumb gap row      |
| Sweep failure line (`🚨`) for a post-condition defect the sweep could not fix; in-progress rows are optional                                                                                                                                                         | Thread on the statuses gap row        |
| Playbook-level hook actions (wrap a block of steps with before, after, replace hooks)                                                                                                                                                                                | Thread on the hook design             |

## Roland feedback map

Source: Roland, Allyte marketplace repo setup. "Today" is verified against the current playbooks and specs.

| #   | Feedback                                       | Cause today                                                                                                                                                                                           | Built-in behavior (all repos)                                                                                                                                      | Init scaffold                                                           | Hook point (this repo only)                                              |
| --- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | DevOps foundation before features              | `init` renders only `.xe/` context docs (product, engineering, architecture, process). Nothing scaffolds the repo; blueprint's first wave is product features                                         | Blueprint seeds a Phase 0 "Foundation" wave from init's foundation rollout                                                                                         | Catalog of foundation items, detected vs missing (below)                | `init.implement:scaffold` for repo-specific pipelines                    |
| 2   | Agent resists requirement changes mid-build    | `create`, `change`, `fix` say: stop immediately, return to the spec phase, never deviate without approval. `feature-scope` says push back on the design. No light path; the agent defends the spec    | New `spec-amend` action (below); stance rule: requirement changes after learning are expected                                                                      | None                                                                    | Optional `feature.amend:gate` for orgs that need sign-off                |
| 3   | Fear of low-quality output; no guardrails      | Architecture and engineering templates hold principles and stack. Spec template has Architecture Constraints but nothing enforces NFRs, security, stability, or design. Nothing guides a landing page | NFR coverage check in spec; code reviewed against standards in closure; design support is out of scope here ([236](https://github.com/Xerilium/catalyst/pull/236)) | Standards stubs from 3-4 init questions: `nfr`, `security`, `stability` | `create.specifying.yml`, `create.closing.yml` filtered by `when.feature` |
| 4   | Checkpoint mode spec ignored gathered know-how | `context-files` is read at scope (Step 1.5) but `feature-spec.md` has no context input and no step requires FRs to trace to those docs. No persistent home for know-how                               | Context binding and coverage table (below)                                                                                                                         | `.xe/context/` library with `index.md`; init offers to import docs      | `create.specifying.yml` for always-on docs                               |
| 5   | Unclear feature sizing                         | `feature-scope` offers "Too large: split" with no criteria; blueprint records `complexity` with no rubric                                                                                             | Sizing rubric in scope and blueprint plan; `catalyst check` warns on oversize spec                                                                                 | `sizing` thresholds written to config with defaults                     | None                                                                     |

### 1. Foundation scaffolding

Init writes cheap, deterministic items directly and emits the rest as a foundation rollout that blueprint runs first.

| Item                                   | Init action                                       | Exists in Catalyst                                                 |
| -------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------ |
| Labels                                 | Direct: run label sync                            | `sync-repo-labels.yaml`                                            |
| AI instructions (`CLAUDE.md`, etc.)    | Direct: render from product and engineering docs  | `setup-claude-plugin.yaml`, `setup-copilot-plugin.yaml`            |
| Standards stubs (#3), context dir (#4) | Direct: render templates                          | New templates                                                      |
| PR sweep and Autopilot config          | Direct: write `execution-mode` and `labels` keys  | Config keys exist                                                  |
| CI pipelines, test infra               | Foundation rollout feature: needs stack decisions | `devops-build`, `devops-release` specs (Catalyst's own, as models) |
| Release and environments               | Foundation rollout feature, optional              | None                                                               |

### 2. Spec amendment path

New action `spec-amend.md`, called from Phase 3 of `create`, `change`, and `fix` instead of "stop immediately":

1. Trigger: new information from the code or tests, or the user changes a requirement mid-build
2. Record one line of what was learned; classify the change (clarify, add, change, remove FR)
3. Edit the spec in place (it is a living document); log the reason via `decision-record.md` (Why = what was learned, Rejected = the old behavior); run `catalyst check`
4. List affected tests and code; resume Phase 3 at the tests
5. Approval by mode: `interactive`, `checkpoint-review`, `spec-review` ask once (AUQ); `final-review`, `autonomous` apply, log `Amend: {what} — {why}` in rollout Notes, and surface at the final review. Removing or renumbering an FR always asks (existing rule)
6. Stance line in each playbook: new information changing the plan is the process working; amend, do not defend the old spec

### 3. Guardrails

| Layer          | Behavior                                                                                                                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Standards docs | `.xe/standards/{nfr,security,stability}.md`: short stubs rendered at init from 3-4 questions (uptime target, data sensitivity, UI or brand present). Design is separate ([236](https://github.com/Xerilium/catalyst/pull/236)) |
| Auto-read      | Spec, plan, and closure read every standards doc by convention; no config needed                                                                                                                                               |
| Spec           | Each NFR category in `nfr.md` needs a line in the spec or `N/A: {reason}`; `catalyst check` flags a missing category                                                                                                           |
| Closure        | Review compares the diff to the standards and lists deviations; repo-specific audits (a11y, Lighthouse) attach as `create.closing.yml` hooks                                                                                   |

### 4. Context binding

| Step             | Behavior                                                                                                                                              |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scope            | Record `context-files` and matching `.xe/context/index.md` entries in rollout `## Context`; offer matches by feature id and keywords                  |
| Spec             | `feature-spec.md` takes `context` as input; every Q round shows which docs informed the proposed FRs                                                  |
| Before approval  | Coverage table in the approval AUQ: each context doc or section maps to an FR id or `Not used: {reason}`. Unmapped items block approval in every mode |
| Autonomous modes | Table is written to rollout Notes so a reviewer can see what was ignored                                                                              |

### 5. Sizing rubric (defaults to calibrate on Roland's repo)

Recommend a split when any holds: more than one persona outcome that ships alone; more than about 6 scenarios or 40 FRs; more than one layered interface; plan over about 15 tasks; spans more than one blueprint wave. Output: sequenced efforts as a multi-run rollout (existing mechanism). Thresholds live in config `sizing` so repos can tune them.

## Default feature patterns (pit of success)

### Roland's gap: init and blueprint never ran

Evidence from PR 24: `.xe/engineering.md`, `.xe/standards/`, and `.xe/process/development.md` never existed in history; `.xe/features/blueprint.md` was created once (2 features) and deleted on 2026-09-25; the 9 service specs were added ad hoc through `create`/`change` with no decomposition. Catalyst did not stop him: `feature-code.md` halts on missing templates and architecture docs, but no playbook checks `engineering.md`, `process/development.md`, or a blueprint.

### Preflight (proposal)

Runs at the start of `create`, `change`, and `fix`, before Phase 0 scope. Read-only checks, one report line each.

| Check                                                                    | If missing                                                                                      |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `.xe/product.md`, `.xe/architecture.md`                                  | Offer `/catalyst:init`                                                                          |
| `.xe/engineering.md`, `.xe/process/development.md`                       | Offer `/catalyst:init` (renders them)                                                           |
| `.xe/customer-journey.md` when the product has actor workflows           | Offer `/catalyst:init` (renders it; `product.md` links it)                                      |
| Blueprint or feature map (`.xe/features/architecture-map.md`)            | Offer `/catalyst:blueprint` when the repo has more than N features or the request spans several |
| `architecture.md` rows still `Open decision` that the new FRs would name | Block FRs that name the technology until settled, or the user passes `spike`                    |

| Mode                                        | Behavior                                                                                                |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `interactive`, `checkpoint-review`          | AUQ: run init/blueprint now, skip once (logged in rollout Notes), or cancel                             |
| `spec-review`, `final-review`, `autonomous` | Cannot ask mid-run: stop before scope and report what is missing; `--skip-preflight` logs and continues |

Cheap to run, skippable, and logged, so it never traps a repo that chose a lean setup. `catalyst check` reports the same missing files so CI sees them.

### Layout: feature kinds

Global defaults, renameable in `.xe/config/catalyst.json`. The kind is a feature ID prefix (works today: `{feature-id}` is a kebab slug); nested `features/api/...` directories need ID support and are a later option.

| Kind   | Feature ID         | Code path               | Owns                                                                       |
| ------ | ------------------ | ----------------------- | -------------------------------------------------------------------------- |
| API    | `api-<resource>`   | `src/api/<resource>/`   | HTTP surface for one resource; auth, validation, calls to domain; no logic |
| Client | `client-<system>`  | `src/clients/<system>/` | One outbound system; its fake lives beside it                              |
| Page   | `page-<name>`      | `src/pages/<name>/`     | UI only; calls `api-*`                                                     |
| Hook   | `hook-<source>`    | `src/hooks/<source>/`   | Inbound events (webhooks)                                                  |
| Job    | `job-<name>`       | `src/jobs/<name>/`      | Timers and batch work                                                      |
| Domain | `domain-<concept>` | `src/domain/<concept>/` | Entities and rules (entitlement, assignment); shared entities live here    |
| Shared | `shared-<concern>` | `src/shared/<concern>/` | Cross-cutting (sign-in, telemetry)                                         |
| Infra  | `infra-<scope>`    | `infra/<scope>/`        | Hosting, identity, store provisioning                                      |

Rules:

| Rule                 | Default                                                                                                                                                                                                                                |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One kind per feature | A spec with a page and an API is two features. `catalyst check` warns on no kind, or more than one interface kind                                                                                                                      |
| Naming               | `<kind>-<noun>`; the noun is the thing owned, not the project (`api-purchases`, not `marketplace-purchases-api`). Resource names match across API, domain, and page                                                                    |
| Dependency direction | `page -> api -> domain -> client`; `hook, job -> domain -> client`; `shared` may be used by `api`, `page`, `hook`, `job`; `client` depends on nothing; no feature depends on `infra-*`; shared entities never live in an infra feature |
| Enforcement          | `catalyst deps` fails on a violation of `layers` in config; `catalyst check` warns on naming                                                                                                                                           |
| Code layout          | `architecture.md` template's Repository Structure mirrors the kinds; `init`/`blueprint` fill it; `traceability.paths.code` is derived from it; `check` fails when a code root is not in `catalyst.json`                                |
| Where does this go?  | `create` asks it from the tree and proposes a path; never a flat `*-core` file name                                                                                                                                                    |
| Grouping             | Blueprint groups features by functional area; a committed, generated `.xe/features/README.md` index lists them by kind and area (survives deleting the working `blueprint.md`)                                                         |

Config shape (proposed):

```json
{
  "featureKinds": {
    "api": "src/api",
    "client": "src/clients",
    "page": "src/pages",
    "hook": "src/hooks",
    "job": "src/jobs",
    "domain": "src/domain",
    "shared": "src/shared",
    "infra": "infra"
  },
  "layers": {
    "page": ["api", "shared"],
    "api": ["domain", "shared"],
    "hook": ["domain", "shared"],
    "job": ["domain", "shared"],
    "domain": ["domain", "client"],
    "shared": ["domain", "client"],
    "client": [],
    "infra": ["infra"]
  }
}
```

Applied to PR 24: `client-saas-fulfillment`, `client-hub-service`, `api-purchases` (activation), `api-purchase-intents`, `api-saas-subscriptions` (list, assign, share), `domain-entitlement`, `domain-saas-subscription` (shared entities), `hook-marketplace-webhook`, `job-reconciliation`, `page-activation`, `page-subscriptions`, `shared-sign-in`, `infra-service`. This removes the god feature, the backwards webhook-to-sign-in dependency, and the 3 naming schemes.

### Rename path

Kinds are defaults, not a cage; repos with existing flat IDs need a migration path.

| Need                        | Behavior                                                                                                                                                                                  |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rename a kind or prefix     | Edit `featureKinds`; `catalyst check` uses the new names                                                                                                                                  |
| Rename or split one feature | New `catalyst rename-feature <old> <new>`: moves `.xe/features/<old>/`, rewrites `FR:<old>/` refs in specs, `@req` tags, `dependencies:`, rollouts, and config globs; prints a diff first |
| Existing flat repos         | `check` warns only (no failures) until a `layers` block exists; `blueprint` offers a one-time "propose kind mapping" pass that emits a rename rollout                                     |
| Opt out                     | `featureKinds: {}` disables kind and layering checks                                                                                                                                      |

### Other PR 24 findings folded in

| PR 24 problem                                                                  | Catalyst change                                                                                                   | Where it lands                                     |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Specs name tech while the stack is an open decision (#5)                       | Spec gate (preflight row above); spec lint flags GUIDs, `api-version`, SKUs, routes inside FRs (#13)              | Phase 5 (gate), Phase 6 (lint)                     |
| Query-shaped FR vs store limits (#6)                                           | `feature-plan.md` checklist item: each query FR checked against the chosen store                                  | Phase 5                                            |
| Project-wide decisions filed per feature; stray docs (#9)                      | Route to `.xe/features/design-decisions.md`; allow only `spec`, `design-decisions`, `research`, `runbook`         | Phase 5 (text), Phase 6 (check)                    |
| Stale PR body, "Addressed" replies, no PR CI, over-long `description` (#10-12) | Default CI workflow running `catalyst check`; PR-body generator from the diff; `pr-update` shows the changed line | Separate follow-up (PR workflows; ties to Phase 3) |

## Recommendation

Option 2 for hooks (file-name hooks, no config), but ship behavior fixes first because most of Roland's feedback does not need hooks:

1. **Built-in first**: spec amendment, context binding, sizing rubric (playbook edits, no engine work), plus the preflight and kind-naming text (same playbooks, same PR)
2. **Then defaults for quality**: standards stubs and foundation scaffolding at init/blueprint
3. **Then enforcement**: kind and layering rules in `catalyst check`/`deps`, rename command
4. **Then hooks**: Arc provides the mechanism (0.5); Catalyst exposes it on the PR commands first (unblocks FH), then every other workflow (0.6)
5. **Separately**: Propose breadcrumb, resume, and liveness upstream as generic sweep features rather than hooks (see [Follow-ups for Catalyst](#follow-ups-for-catalyst))

Rationale: Smallest changes close the loudest complaints (2, 4, 5). Hooks are the right tool for repo-specific gates (FH 880, an a11y audit) and wrong for universal behavior. Feature layout is universal too, so it ships as defaults that a repo can rename or turn off, not as hooks each repo must write. One file-name rule for all workflows avoids a PR-only mechanism that later needs a second one.

## Phased plan

| Phase | Scope                                                                                                                                                                                                                                                                                                                                                                                          | Size   | Closes                                        | Depends on                                |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------- | ----------------------------------------- |
| 1     | Playbook text only: `spec-amend.md` + stance line in `create`, `change`, `fix`; sizing rubric in `feature-scope` and blueprint plan; `context` input and coverage table in `feature-spec.md`; FRs in `feature-workflow`                                                                                                                                                                        | Small  | Roland 2, 4, 5                                | None                                      |
| 2     | Templates and init: standards stubs, `.xe/context/` library, init questions, direct scaffolds (labels, AI instructions, config), foundation rollout, blueprint Phase 0 wave; FRs in `init-workflow`, `engineering-context`, `blueprint-workflow`                                                                                                                                               | Medium | Roland 1, 3 (default)                         | Phase 1 for context binding               |
| 3     | Hook support in Catalyst (needs Arc hooks, part A): file-name hooks for the PR commands (`pr-sweep.certifying`, `pr-sweep.certified`, `pr-update.updated`, `pr-review.reviewed`, `pr.reconciling`/`reconciled`, `pr.yml`), default-branch read, fork rule, `catalyst check` rule; port FH's behaviors                                                                                          | Medium | FH 880, hotfix                                | Arc 0.5                                   |
| 4     | Generalize hooks: the same file-name rule across `init`, `blueprint`, `create`/`change`/`fix`, `explore`; local-workflow inputs                                                                                                                                                                                                                                                                | Medium | Roland 1, 3 (repo-specific)                   | Phase 3                                   |
| 5     | **Preflight + feature-kind text**: preflight at start of `create`/`change`/`fix` (offer init/blueprint, open-decision spec gate); `<kind>-<noun>` naming and "where does this go?" in `feature-scope` and blueprint plan; `architecture.md` template Repository Structure by kind; store-capability check in `feature-plan`; decision routing; FRs in `feature-workflow`, `blueprint-workflow` | Small  | Roland PR 24 #1-3, 5-7, 9; init/blueprint gap | None; share Phase 1's PR (same playbooks) |
| 6     | **Kind enforcement**: `featureKinds` and `layers` config, `catalyst check` naming/one-kind/code-root rules, `catalyst deps` layering failure, derived `traceability.paths.code`, generated `.xe/features/README.md`, spec lint (GUID, `api-version`, SKU), `catalyst rename-feature`, `blueprint` kind-mapping pass for flat repos                                                             | Medium | PR 24 #1, 4, 7, 9, 13                         | Phase 5                                   |
| Later | `pr-*.reviewing`/`updating` extras, `pr-sweep.surveyed`, report statuses, core options for a11y, security, and Lighthouse checks, init profiles by stack, nested `features/<kind>/` directories, default PR CI workflow and PR-body generator (PR 24 #10-12)                                                                                                                                   | n/a    | n/a                                           | On demand                                 |

### Ordering

| Wave | Run in parallel                                                                       | Why                                                                               |
| ---- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| A    | Phase 1 + 5 (one PR, `feature-workflow`), Phase 3 (PR slice, `pull-request-workflow`) | All text/engine work with no dependencies; Phase 1 and 5 touch the same playbooks |
| B    | Phase 2 (init/blueprint templates)                                                    | Shares the init and blueprint playbooks and templates                             |
| C    | Phase 6, Phase 4                                                                      | Need the schema from 5 and 3; independent of each other                           |

Phases 1 and 3 are independent and can run in parallel as separate PRs. Phase 5 is the cheapest fix for Roland's PR 24 problems and should not wait for anything.

## Open questions for Michael

Decided in the PR thread (kept for the record):

- **Hook design**: File-name hooks, no config. YAML playbooks only. Always run. Options live in core, not packaged hooks. Split into Arc hooks and the Catalyst workflow, moved to 0.6
- **Tighten-only**: Yes. Loosening a requirement would need a config option in core
- **Hook-owned idempotence**: Yes. Hooks run every time; no cache

Hooks and PR slice:

1. FH reconcile: With `catalyst pr` and `catalyst-pr.yml` on main, FH's `pnpm pr` is the same job. Does FH migrate and retire its lifecycle core? Recommendation: Yes, after FH compares its `FR:pr-lifecycle` rules to `catalyst pr`. `pr.yml` stays generic and is not a v1 need for FH
2. FH breadcrumb, resume, and liveness: Propose upstream as a Catalyst follow-up. These keep a long sweep alive: a progress note before each round, resume of a dead agent from that note, and a kill after 45 minutes of silence. Recommendation: Yes, separate item (see [Follow-ups for Catalyst](#follow-ups-for-catalyst))

All-workflow extension and Roland's feedback:

3. **Ship order**: Do Phase 1 (playbook-only amend, context, sizing) and Phase 5 (preflight, kind text) before any hook work, since they close three of Roland's five plus PR 24's worst problems without new schema? Recommendation: Yes; run Phase 3 in parallel for FH once Arc 0.5 lands
4. **Init scaffolding stance**: Does init write foundation files directly with opinionated defaults (labels, AI instructions, config, standards stubs) and only roll out CI and test infra as features? Or only emit a foundation rollout and write nothing itself? Recommendation: Direct for cheap deterministic items, rollout for anything needing stack decisions
5. Amend autonomy: Under `final-review` and `autonomous`, may the agent apply a spec amendment without asking and surface it at the end? Recommendation: Yes, with the `Amend:` log; FR removal or renumbering still asks
6. Standards and know-how location: New project-owned `.xe/standards/` (NFR, security, stability) and `.xe/context/` (know-how library) next to existing `.xe/` docs, or fold both into `.xe/architecture.md` and `.xe/engineering.md` sections? Recommendation: Separate files, short stubs, so hooks and the coverage table can point at them
7. Sizing thresholds: Start with the defaults above (6 scenarios, 40 FRs, 15 tasks) and tune from Roland's repo, or set none and rely on judgment? Recommendation: Defaults, warn only

Feature patterns (PR 24):

8. **Kind layout as default**: Ship the `<kind>-<noun>` feature IDs, `src/` paths, and `page -> api -> domain -> client` rule as global defaults (warn-only, renameable or off via `featureKinds`), or make it opt-in at init? Recommendation: Default on, warn-only; `catalyst deps` fails only once a repo adds a `layers` block
9. **Preflight stance**: When `engineering.md`, `process/development.md`, or a blueprint is missing, ask in interactive modes and stop with a report in autonomous modes, or always only warn? Recommendation: Ask/stop as proposed, skippable and logged
10. **Phase 5 sharing Phase 1's PR**: Fold preflight and kind text into the Phase 1 `feature-workflow` change, or keep a separate PR? Recommendation: Same change (same playbooks, avoids conflicts); sized Small

## Next step

On approval: Run `/catalyst:change feature-workflow` for Phases 1 and 5 together (`FR:amend.*`, `FR:context.binding.*`, `FR:sizing.*`, `FR:preflight.*`, `FR:feature-kinds.naming`; edit `create-feature.md`, `update-feature.md`, `repair-feature.md`, `feature-scope.md`, `feature-spec.md`, `feature-plan.md`, the `architecture.md` template; add `spec-amend.md`). After Arc 0.5 ships hook support, run `/catalyst:change pull-request-workflow` for Phase 3 (`FR:hooks.*`: file-name hooks, firing points, result contract, precedence, default-branch read, fork rule; update `sweep-pull-requests.md` and the review, update, and loop playbooks; add the hook-name rule to `catalyst check`). Then port FH's behaviors into hook files in FH.

## References

- [FH 880](https://github.com/allytehq/finops-hubs/pull/880) (changes `.claude/commands/pr-sweep.md` and `devops-review` spec)
- [Catalyst 133](https://github.com/Xerilium/catalyst/pull/133) and [192](https://github.com/Xerilium/catalyst/pull/192) (sweep and Autopilot rules)
- `src/resources/playbooks/sweep-pull-requests.md`, `reconcile-pull-request.md`
- `.xe/features/pull-request-workflow/spec.md` (`FR:sweep`, `FR:lifecycle`)
- `.xe/features/playbook-definition/spec.md` (`FR:provider.search-path`)
- `.xe/features/repo-labels/spec.md` (`FR:sync.config.override`)
- `.xe/features/workflow-context/spec.md` (`FR:execution-modes.default`)
- `src/resources/playbooks/create-feature.md`, `update-feature.md`, `repair-feature.md` (§ Spec Changes During Implementation)
- `src/resources/playbooks/actions/feature-scope.md` (Step 1.5, Step 2 sizing), `feature-spec.md`, `decision-record.md`
- `src/resources/playbooks/start-initialization.md`, `start-blueprint.md`
- `.xe/features/init-workflow/spec.md`, `.xe/features/feature-workflow/spec.md`
- `src/resources/playbooks/actions/feature-code.md` (halts on missing templates and architecture docs only), `feature-plan.md`
- `src/resources/templates/specs/architecture.md` (Repository Structure), `src/resources/standards/auq.md` (model for a shipped standard)
- allyte-marketplace PR 24 (Roland): flat feature specs, no `engineering.md`/`standards/`/`process/`, deleted `blueprint.md`
