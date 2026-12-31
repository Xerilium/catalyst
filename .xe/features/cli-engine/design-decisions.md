# Design Decisions: Catalyst CLI

## CLI framework

**Decision**: Commander.js

**Date**: <!-- TODO: determine from git history -->

**Why**: Lightweight, TypeScript-compatible, supports the `catalyst <domain> <action>` subcommand pattern, low ceremony for adding commands, most popular option with strong community

**Rejected**: Yargs — large dependencies and callback-heavy syntax; oclif — plugin architecture is overkill for current scope, though reconsidered if community extensions become critical

## Dynamic command discovery

**Decision**: Playbooks in `src/resources/cli-commands/*.yaml` are auto-registered as first-class CLI commands at startup

**Date**: <!-- TODO: determine from git history -->

**Why**: Allows domain commands (`init`, `blueprint`, `rollout`) to be added via playbooks without CLI code changes; reuses the existing `runCommand()` path

**Rejected**: Hardcoded command registration — requires code changes for every new command

## Command groups

**Decision**: A `cli-commands/{command}/` directory holds the subcommands of `{command}`; the command's own playbook runs as its default subcommand, listed by name (`sync` for `pr`)

**Date**: 2026-12-31

**Why**: Commander gives a flag to the parent when parent and subcommand both declare it, so a parent with options would take `--dry-run` from a subcommand, which would then run for real. A group with no options avoids that.

**Rejected**: `enablePositionalOptions` — needed on the program too, which stops global flags such as `--json` after any command

## Command security model

**Decision**: Load command definitions only from package paths (`dist/resources/cli-commands/`), never from project-local directories

**Date**: <!-- TODO: determine from git history -->

**Why**: Prevents command hijacking by a project's local files overriding package-level commands

## MVP command scope

**Decision**: Ship only infrastructure commands (`--help`, `--version`, `run`) initially; defer all domain commands to follow-on playbooks

**Date**: <!-- TODO: determine from git history -->

**Why**: Underlying features (rollout, blueprint, etc.) are not yet mature enough to expose via CLI; infrastructure must be stable first

## Binary distribution

**Decision**: Ship as a standard Node.js CLI for MVP; defer Node.js SEA (Single Executable Application) compilation to a future phase

**Date**: <!-- TODO: determine from git history -->

**Why**: SEA is still experimental; bundling complexity is not justified until the CLI stabilizes

**Rejected**: vercel/pkg — archived January 2024; Go/Rust — security benefits don't justify maintaining a second language when command hijacking is solved by trusted path loading

## Shell completion

**Decision**: Abandoned; if needed in the future, provide manual installation instructions (matching the approach of `kubectl`, `gh`, `docker`)

**Date**: <!-- TODO: determine from git history -->

**Why**: Auto-install is technically infeasible — zsh requires `fpath` injection before `compinit`, which is too risky to automate; all approaches still require a shell restart

**Rejected**: Eval-based and file-based auto-install — both fail for zsh or require brittle config file manipulation

## Preview flag is `--dry-run`; a playbook's own `dry-run` input wins

**Decision**: Name the preview flag `--dry-run` and the engine mode `dry-run`. Keep `--what-if` as a warned alias for one minor release. When a playbook declares its own `dry-run` input (for example `catalyst pr`), the flag sets that input and does not switch the engine to dry-run mode.

**Date**: 2026-12-17

**Why**: `--dry-run` is what git, kubectl, npm, helm, and rsync use, so agents and non-Microsoft users expect it. Two names made AI apply inconsistent patterns across repos. A global mode switch would turn `catalyst pr --dry-run` into a step listing instead of the reconcile preview it prints today.

**Rejected**:

- **Keep `--what-if`**: Matches PowerShell only; PowerShell `-WhatIf` stays inside PowerShell code.
- **Drop `--what-if` at once**: Breaks scripts with no warning period.
- **Reserve `dry-run` globally**: Breaks the `pr` and `pr retarget` input flags.

**Evidence**:

- [Issue 384](https://github.com/Xerilium/catalyst/issues/384)
