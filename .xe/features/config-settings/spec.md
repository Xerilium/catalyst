---
id: config-settings
title: Config Settings
description: One typed config object for every Catalyst setting, with its type and default.
dependencies:
  - error-handling
---

<!-- markdownlint-disable single-title -->

# Feature: Config Settings

## Purpose

Give Catalyst one typed config object. Every setting has its type and default in one place, so every feature reads it the same way: `Config.{path}`.

## Scenarios

### FR:config: Config object

Developer needs every Catalyst setting in one typed object so that features read settings with the same defaults and type rules and need no lookup function.

- **FR:config.@json** (P2): Interface: `.xe/config/catalyst.json` at the project root
  - A property path is the dotted path to its value; `pullRequests.merge.excludeRepos` is `{ "pullRequests": { "merge": { "excludeRepos": [...] } } }`
  - Property names are camelCase
- **FR:config.@env** (P2): Interface: process environment variables named `CATALYST_*`
- **FR:config.@api** (P2): Interface: `Config`, `createConfig(text?, env?)`, and `loadConfig(projectRoot, env?)` from `src/core/config`
- **FR:config.input** (P2):
  - Config text (string?) — content of `.xe/config/catalyst.json`; the caller picks the working tree or the base branch
  - Environment (object?) — default the process environment
- **FR:config.startup** (P2): `Config` MUST load `.xe/config/catalyst.json` from the working directory once, on first use
  - **FR:config.startup.env** (P2): `Config.env` MUST read the environment without loading the config file
- **FR:config.missing** (P2): Config MUST treat a missing or blank file as a file with no settings
- **FR:config.invalid** (P1): Config MUST fail with a `ConfigInvalid` error when the text is not a JSON object
  > - @req FR:error-handling/catalyst-error
- **FR:config.value** (P1): Config MUST hold the set value when its type matches the property type
  - **FR:config.value.strings** (P1): Config MUST keep only the string items of a `string[]` value
  - **FR:config.value.inner** (P2): Config MUST check only a property's top-level type; the owning feature checks inner values
- **FR:config.default** (P1): Config MUST hold the property default when the property is not set
  - **FR:config.default.mismatch** (P2): Config MUST hold the property default when the set value has a different type
  - **FR:config.default.copy** (P3): Config MUST hold a new copy of an array or object default in each config object
- **FR:config.legacy** (P2): Config MUST read a property from its 0.4 name when the current name is not set
  - 0.4 names: `pull-requests` for `pullRequests`, `long-lived-branches` for `longLivedBranches`, `skip-checks` for `skipChecks`, `never` for `excludeRepos`, `approval-waiver-days` for `approvalWaiverDays`, `strict-check` for `strictCheck`
- **FR:config.env** (P2): Config MUST read each `Config.env` property from its `CATALYST_*` variable at access time
  - **FR:config.env.boolean** (P3): Config MUST read `1` or `true` as true for a boolean environment property
    - **FR:config.env.boolean.other** (P3): Config MUST read any other value as false
  - **FR:config.env.empty** (P3): Config MUST treat an empty environment variable as not set
- **FR:config.output** (P2): Config object (@req FR:$config)

### FR:github: GitHub workflow settings

Project Maintainer needs the GitHub settings that the Catalyst PR workflows read listed so that they can set up Autopilot without reading workflow files.

- **FR:github.token** (P4): PR workflows MUST merge with the workflow token (`GITHUB_TOKEN`), or with the optional secret `CATALYST_TOKEN` when set
- **FR:github.runs-on** (P4): PR workflows MUST run on variable `CATALYST_RUNS_ON` when set, else on the default runner in the workflow file
  - The variable holds a JSON runner label or array

### Non-functional Requirements

None

## Data Model

File properties read from the working tree unless marked base branch.

- **FR:$config** (P2): **`CatalystConfig`** — every Catalyst setting
  - `autonomy` (boolean) — Whether Catalyst agents act on their own without asking; default `false`
  - `check` (@req FR:$config-check)
  - `labels` (@req FR:$config-labels)
  - `pullRequests` (@req FR:$config-pull-requests) — all base branch
  - `traceability` (@req FR:$config-traceability)
  - `env` (@req FR:$config-env) — read from environment variables, never from the file
- **FR:$config-check** (P3): **`CheckConfig`** — Settings for `catalyst check`
  - `rules` (map<string, string>) — Rule ID or `{namespace}.*` to the rule's severity
    - Allowed values: `error`, `warning`, `disable`. Default: `{}`.
  - `prTitleScopes` (string[]) — Pull request title scopes `catalyst check` accepts besides feature IDs
    - Default: `[]`
- **FR:$config-labels** (P3): **`LabelsConfig`** — Settings for the repository's label names
  - `style` (string) — Which label names Catalyst uses
    - Allowed: `key-value`, `simple`, `custom`. Default: empty, which uses the standard names.
  - `names` (map<string, string>) — Label ID to the repository's label name
    - Default: `{}`
- **FR:$config-pull-requests** (P2): **`PullRequestsConfig`** — Settings for pull request workflows
  - `longLivedBranches` (string[]) — Branches never deleted or retargeted
    - Default: `[]`
  - `reconcile` (@req FR:$config-reconcile)
  - `sweep` (@req FR:$config-sweep)
  - `merge` (@req FR:$config-merge)
- **FR:$config-reconcile** (P2): **`ReconcileConfig`** — Settings for pull request reconcile
  - `skipChecks` (string[]) — Check names reconcile ignores
    - Default: `[]`
- **FR:$config-sweep** (P3): **`SweepConfig`** — Settings for the sweep manager
  - `maxWorkers` (int) — Most workers the sweep manager runs at once
    - Default: `3`; a value below 1 is not valid, and the sweep manager uses `3`
    - Rationale: Each worker costs tokens and a worktree. A cap lets a project trade sweep speed for cost.
- **FR:$config-merge** (P1): **`MergeConfig`** — Settings for Autopilot merges
  - `excludeRepos` (string[]) — `owner/repo` patterns, `*` wildcards, that Autopilot never merges
    - Default: `[]`
  - `approvalWaiverDays` (map<string, int>) — `owner/repo` pattern to days of inactivity that waive code-owner sign-off
    - Default: `{}`
  - `strictCheck` (boolean) — Fail the Catalyst check gate on a warning
    - Default: `false`
  - `checks` (string) — Where the merge gates read check results: `remote-local` (default; GitHub checks first, a local CI pass comment when CI reports nothing), `remote` (GitHub checks only), or `local` (a local CI pass comment only)
    - Default: `remote-local`; any other value is `remote-local`
  - `requireLoop` (string) — When a clean pr-loop is required before merge: `never` (default), `missing-codeowners`, or `always`
    - Default: `never`; any other value is `never`
    - `missing-codeowners` requires it when `CODEOWNERS` has no owner rule and the base branch's rules require no approvals, so the loop replaces human review
    - `always` requires it on every PR, whether or not code owners or approvals are also required
- **FR:$config-traceability** (P3): **`TraceabilityConfig`** — Settings for `catalyst traceability`
  - `default` (@req FR:$config-trace-modes) — Project modes
    - Default: `{}`
  - `features` (map<string, @req FR:$config-trace-modes>) — Feature ID or `*` pattern to its modes
    - Default: `{}`
  - `paths` (@req FR:$config-paths)
  - `gitignore` (boolean) — Skip paths that `.gitignore` ignores
    - Default: `true`
  - `thresholds` (@req FR:$config-thresholds)
    - Default: `{}`
  - `featureDirs` (string[]) — Folders that hold feature specs
    - Default: `[".xe/features/", ".xe/initiatives/"]`
- **FR:$config-trace-modes** (P3): **`TraceabilityMode`** — Which traceability gaps a feature reports
  - `code` (string?) — Mode for code gaps
  - `test` (string?) — Mode for test gaps
    - Allowed: `error`, `warning`, `inherit`, `disable`. Default: not set, which uses the parent level.
- **FR:$config-thresholds** (P3): **`ThresholdConfig`** — Minimum coverage that `catalyst traceability` requires
  - `implementation` (int?) — Minimum implementation coverage, in percent
  - `test` (int?) — Minimum test coverage, in percent
    - Validation: 0-100. Default: not set, which requires no minimum.
- **FR:$config-paths** (P3): **`TraceabilityPaths`** — Paths that traceability scans
  - `code` (string[]) — Source paths to scan
    - Default: `["src/"]`
  - `test` (string[]) — Test paths to scan
    - Default: `["tests/", "__tests__/", "test/", "**/*.test.*", "**/*.spec.*"]`
  - `exclude` (string[]) — Paths to skip
    - Default: `["**/node_modules/**", "**/dist/**", "**/build/**", "**/.git/**", "**/coverage/**"]`
- **FR:$config-env** (P2): **`EnvConfig`** — Settings read from environment variables
  - `CATALYST_ACP_COMMAND` (string) — Command that starts an ACP agent
    - Default: empty
  - `CATALYST_CHECKS_TOKEN` (string) — GitHub token for check runs
    - Default: empty
  - `CATALYST_DIAGNOSTICS` (boolean) — Show framework logs
    - Default: `false`

## Architecture Constraints

None

## External Dependencies

None
