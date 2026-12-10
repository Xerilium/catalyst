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
  - A property path is the dotted path to its value; `pull-requests.merge.never` is `{ "pull-requests": { "merge": { "never": [...] } } }`
  - Property names are kebab-case (`pull-requests`, `skip-checks`); kebab-case is valid JSON, and renaming would break existing configs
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
  - `check` (@req FR:$config-check)
  - `labels` (@req FR:$config-labels)
  - `pull-requests` (@req FR:$config-pull-requests) — all base branch
  - `traceability` (@req FR:$config-traceability)
  - `env` (@req FR:$config-env) — read from environment variables, never from the file
- **FR:$config-check** (P3): **(@req FR:$config-check)** — Settings for `catalyst check`
  - `rules` (object) — rule ID or `{namespace}.*` to `error`, `warning`, or `disable`
    - Default: `{}`
- **FR:$config-labels** (P3): **(@req FR:$config-labels)** — Settings for the repository's label names
  - `style` (string) — Which label names Catalyst uses
    - Allowed: `key-value`, `simple`, `custom`. Default: empty, which uses the standard names.
  - `names` (object) — Label ID to the repository's label name
    - Default: `{}`
- **FR:$config-pull-requests** (P2): **(@req FR:$config-pull-requests)** — Settings for pull request workflows
  - `long-lived-branches` (string[]) — Branches never deleted or retargeted
    - Default: `[]`
  - `reconcile` (@req FR:$config-reconcile)
  - `merge` (@req FR:$config-merge)
- **FR:$config-reconcile** (P2): **(@req FR:$config-reconcile)** — Settings for pull request reconcile
  - `skip-checks` (string[]) — Check names reconcile ignores
    - Default: `[]`
- **FR:$config-merge** (P1): **(@req FR:$config-merge)** — Settings for Autopilot merges
  - `never` (string[]) — `owner/repo` patterns, `*` wildcards, that Autopilot never merges
    - Default: `[]`
  - `approval-waiver-days` (object) — `owner/repo` pattern to days of inactivity that waive code-owner sign-off
    - Default: `{}`
  - `strict-check` (boolean) — Fail the Catalyst check gate on a warning
    - Default: `false`
- **FR:$config-traceability** (P3): **(@req FR:$config-traceability)** — Settings for `catalyst traceability`
  - `default` (object) — Project `code` and `test` modes
    - Default: `{}`
  - `features` (object) — Feature ID or `*` pattern to `code` and `test` modes
    - Default: `{}`
  - `paths` (@req FR:$config-paths)
  - `gitignore` (boolean) — Skip paths that `.gitignore` ignores
    - Default: `true`
  - `thresholds` (object) — Minimum `implementation` and `test` coverage
    - Validation: 0-100. Default: `{}`
  - `featureDirs` (string[]) — Folders that hold feature specs
    - Default: `[".xe/features/", ".xe/initiatives/"]`
- **FR:$config-paths** (P3): **(@req FR:$config-paths)** — Paths that traceability scans
  - `code` (string[]) — Source paths to scan
    - Default: `["src/"]`
  - `test` (string[]) — Test paths to scan
    - Default: `["tests/", "__tests__/", "test/", "**/*.test.*", "**/*.spec.*"]`
  - `exclude` (string[]) — Paths to skip
    - Default: `["**/node_modules/**", "**/dist/**", "**/build/**", "**/.git/**", "**/coverage/**"]`
- **FR:$config-env** (P2): **(@req FR:$config-env)** — Settings read from environment variables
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
