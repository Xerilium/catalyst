---
id: cli-engine
title: CLI Engine
description: Command-line interface for executing Catalyst playbooks and establishing the CLI framework for future commands.
dependencies:
  - ai-plugin
  - config-settings
  - context-storage
  - error-handling
  - feature-context
  - playbook-definition
  - playbook-engine
  - pull-request-workflow
  - req-traceability
---

<!-- markdownlint-disable single-title -->

# Feature: CLI Engine

## Purpose

Provide a minimal command-line interface for executing Catalyst playbooks directly, establishing the CLI framework for future command expansion, and enabling manual testing of the playbook engine without AI mediation.

## Scenarios

### FR:cli: CLI Framework

Developer needs to interact with Catalyst from the terminal so that playbooks can be executed, inspected, and debugged without AI mediation.

- **FR:cli.entry** (P1): CLI MUST provide a single entry point
  - Command: `npx catalyst` or `catalyst` (if globally installed)
  - Package: `@xerilium/catalyst` with `bin.catalyst` in package.json

- **FR:cli.help** (P2): CLI MUST provide help information
  - `catalyst --help` or `catalyst -h` lists available commands with descriptions
  - `catalyst run --help` shows run command options
  - Running `catalyst` with no arguments shows help

- **FR:cli.version** (P3): CLI MUST display version information
  - `catalyst --version` or `catalyst -v` shows package version

- **FR:cli.banner** (P3): CLI MUST display ASCII art banner on help
  - Banner shown with `catalyst --help` output
  - Banner NOT shown on `catalyst run` or error output
  - Banner respects `--quiet` flag (suppressed when quiet)

- **FR:cli.dynamic** (P2): CLI MUST expose playbooks as first-class commands
  - Playbooks in `src/resources/cli-commands/` directory become CLI commands
    > - @req FR:context-storage/storage.framework
  - Command name derived from filename (e.g., `init.yaml` → `catalyst init`)
  - CLI discovers `.yaml` and `.yml` files in the directory
  - CLI passes full path to `PlaybookProvider.loadPlaybook()` for loading
  - CLI uses `Engine.run()` for execution (via existing `runCommand()`)
  - Commands appear in `catalyst --help` output

- **FR:cli.dynamic.subcommands** (P2): CLI MUST expose each playbook in `cli-commands/{command}/` as `catalyst {command} {subcommand}`
  - **FR:cli.dynamic.subcommands.bare** (P2): CLI MUST run the `{command}` playbook when no subcommand is named
  - **FR:cli.dynamic.subcommands.help** (P2): CLI MUST show the usage, description, and options of the bare command and every subcommand in `catalyst {command} --help`

- **FR:cli.dynamic.input-flags** (P2): CLI MUST expose each declared playbook input as a `--<input>` option alongside `-i <input>=<value>`
  - Option description comes from the input's `description`, with any `allowed` values listed and required inputs marked
  - The named option takes precedence when both set the same input
    > - @req FR:cli.dynamic.positional.precedence
  - Inputs whose names collide with a command's own options are skipped
  - A playbook that fails to parse contributes no options, so `catalyst --help` still works

- **FR:cli.dynamic.positional** (P2): CLI MUST accept each declared playbook input as a positional argument, in declaration order
  - `catalyst pr 193` is the same as `catalyst pr --pr-number 193`
  - Boolean inputs are flags only
  - **FR:cli.dynamic.positional.precedence** (P2): CLI MUST accept first property value from inputs in order: named flag, `-i`, positional arguments

- **FR:cli.dynamic.dry-run** (P3): CLI MUST accept `--dry-run` flag
  - `catalyst <command> --dry-run` passes `mode: 'dry-run'` to `Engine.run()`
  - Behavior is identical to `catalyst run <playbook-id> --dry-run`
  - A playbook that declares its own `dry-run` input receives the flag as that input instead
  - **FR:cli.dynamic.dry-run.alias** (P3): CLI MUST accept `--what-if` as a deprecated alias of `--dry-run`
    > - @req FR:run.dry-run.alias

- **FR:cli.preview-flag** (P2): CLI commands that preview work without making changes MUST name the flag `--dry-run`
  - Source files, specs, and workflows MUST NOT introduce another preview flag name, except the deprecated `--what-if` alias
  - PowerShell code MAY use `-WhatIf` where the language requires it

- **FR:cli.plugin-stale** (P2): CLI MUST warn when the user's installed Claude Code `catalyst` plugin is older than the CLI
  - Warning goes to stderr, once per invocation, and names both versions and the exact fix command: `claude plugin update catalyst@xerilium`, with `--scope project` or `--scope local` appended when the stale install is not user-scope
  - Installed version is read from `~/.claude/plugins/installed_plugins.json` (`CLAUDE_CONFIG_DIR` overrides `~/.claude`)
  - Applicable installs are every user-scope install plus project- and local-scope installs whose project path contains the working directory (symlinks resolved)
  - The newest applicable install is compared against the CLI
  - Versions follow SemVer precedence, so a prerelease sorts below its release
  - A prerelease CLI emits no warning (there is no newer published plugin)
  - Warning is emitted only for commands that run; `--quiet`, `--json`, `--version`, and `--help` skip it
  - A missing, unreadable, or unrecognized plugin record, or an unparsable version, emits no warning
  - The command's behavior and exit code are unchanged by the check

- **FR:cli.plugin-version** (P1): `catalyst check` and `catalyst init` MUST run the plugin version check from `ai-plugin` `FR:bootstrap.version` implicitly, before their own work
  - On failure, the CLI prints the bootstrap message to stderr and exits 1 without running the command
  - On a warning or notice only, the CLI prints it to stderr and runs the command
  - `--quiet`, `--json`, `--version`, and `--help` skip the check
  > - @req FR:ai-plugin/bootstrap.version

- **FR:cli.global** (P2): CLI MUST provide global options inherited by all commands
  > - @req FR:config-settings/$config-env
  - `-q, --quiet`: Suppress all output except errors
  - `--json`: Output in compact JSON format (for piping to `jq`)
  - `-v, --verbose`: Enable verbose output (stackable: `-v`, `-vv`, `-vvv`, `-vvvv`)
  - `--debug`: Enable debug output (same as `-vvv`)
  - `--diagnostics`: Include framework instrumentation logs in output. Without this flag, framework logs are suppressed so playbook output stays clean. Equivalent env var: `CATALYST_DIAGNOSTICS=1`.

### FR:run: Run Command

Developer needs to execute playbooks by ID from the command line so that workflows can be tested and debugged.

- **FR:run.execute** (P1): CLI MUST execute playbooks by ID

  > - @req FR:playbook-definition/provider.class
  > - @req FR:playbook-engine/execution.sequential
  - Command: `catalyst run <playbook-id> [--input key=value...]`
  - Inputs passed as repeatable `--input` or `-i` flags
  - Uses `PlaybookProvider.loadPlaybook()` for discovery
  - Uses `Engine.run()` for execution

- **FR:run.dry-run** (P3): CLI MUST support dry-run mode via `--dry-run` flag
  - `catalyst run <playbook-id> --dry-run` passes `mode: 'dry-run'` to `Engine.run()`
  - Dry-run mode returns step metadata without executing actions
  - **FR:run.dry-run.alias** (P3): CLI MUST accept `--what-if` as an alias of `--dry-run` and print a deprecation warning to stderr
  - **FR:run.dry-run.summary** (P3): Output MUST display the dry-run summary (step names, action types, variable references, protocol paths)
  - **FR:run.dry-run.escaped** (P3): Output MUST exclude escaped template references (`\{{var}}`, `\{{var\}}`) — they are literal text, not data flow
  - **FR:run.dry-run.input-value** (P3): Output MUST display each input with its bound value (provided or default) and type
  - **FR:run.dry-run.input-unbound** (P3): Output MUST display an unbound input with only its type
  - **FR:run.dry-run.input-secret** (P3): Output MUST mask the value of an input whose name is secret-like (for example `github-token`, `apiKey`)

- **FR:run.output** (P2): Output: playbook execution progress and return values
  - Show playbook name and status on start
  - Stream step output as playbook executes
  - Show final status (success/failure) on completion
  - Display return outputs to stdout:
    - Primitives (string, number, boolean): print value directly
    - Objects/arrays: print as pretty-printed JSON (default) or compact JSON with `--json` flag
    - No outputs: show success message via logger
  - `--json` flag outputs compact JSON (single line, pipeable to `jq`)

### FR:traceability: Traceability Command

Developer needs to analyze requirements traceability from the CLI so that coverage gaps can be identified without manual inspection.

- **FR:traceability.execute** (P2): CLI MUST run traceability analysis

  > - @req FR:req-traceability/scan.code
  - Command: `catalyst traceability [feature] [--min-priority P1-P5]`
  - Calls `runTraceabilityAnalysis()` from `req-traceability` feature directly
  - Optional `[feature]` argument filters to a single feature by ID, path, or wildcard pattern
  - Feature argument accepts paths (e.g., `.xe/features/foo/spec.md`) and extracts the feature ID
  - Feature argument supports wildcard patterns (`*` and `?`) to match multiple features (e.g., `ai-provider*`)
  - Wildcard matches produce separate reports for each matching feature

- **FR:traceability.output** (P2): Output: traceability report
  - Default: terminal-formatted report via composable formatter API from `req-traceability`
  - Single feature: feature detail followed by aggregate summary at bottom
  - Multi-feature (wildcard): per-feature detail for features with issues, then aggregate summary with feature summary table repeated at bottom
  - `--json`: JSON report via `generateJsonReport()`
  - `--quiet`: suppress all output except errors
  - `--verbose` / `-v`: expands truncated lists in feature detail sections

- **FR:traceability.priority** (P3): CLI MUST support priority filtering
  - `--min-priority <P1-P5>` filters requirements by priority level
  - Invalid priority values produce `InvalidPriority` error (exit code 2)

- **FR:traceability.thresholds** (P2): CLI MUST enforce coverage thresholds
  - Exit code 1 when `thresholdsMet` is false (from traceability analysis)
  - Exit code 0 on success

### FR:deps: Dependency Graph Command

Developer needs to visualize cross-feature dependencies from the CLI so that feature coupling and impact can be assessed before making changes.

- **FR:deps.execute** (P3): CLI MUST run dependency analysis
  - Command: `catalyst deps [feature]`
  - Calls `runDependencyAnalysis()` from `req-traceability` feature directly
  - Optional `[feature]` argument filters output to a single feature or wildcard pattern

- **FR:deps.output** (P3): Output: dependency report
  - Default: human-readable text report with per-feature sections, arrows, and summary
  - `--format json`: JSON output with structured dependency graph
  - `--format mermaid`: Mermaid graph definition for visualization
  - `--reverse`: show reverse dependencies (who depends on this feature)

### FR:index: Feature Index Command

Developer or AI Agent needs to regenerate the feature index from the CLI so that `.xe/features/README.md` stays current with spec frontmatter changes.

- **FR:index.@cli** (P3): Interface: `catalyst index`
- **FR:index.execute** (P3): CLI MUST run the feature index generator
  - Reads frontmatter from every `.xe/features/{id}/spec.md` (recursively, so nested feature IDs are included) and writes the index per artifact contract
    > - @req FR:feature-context/index.@file
    > - @req FR:feature-context/index.generated
    > - @req FR:feature-context/index.content
    > - @req FR:feature-context/index.generated-marker
    > - @req FR:feature-context/spec.@file.nesting
- **FR:index.graceful** (P3): Command MUST NOT hard-fail when a spec is missing the required `description` frontmatter field
  - Logs a warning identifying the offending spec and the FR it violates (FR:feature-context/spec.frontmatter.description)
  - Renders the entry with a `⚠️ missing description` placeholder so the index remains consumable
  - Enforcement of required frontmatter is owned by `catalyst traceability`, not this command; the index is read-only infrastructure
- **FR:index.gitignore** (P3): Command MUST idempotently ensure `.xe/features/.gitignore` excludes the generated README
  - When creating `.gitignore` (did not exist), write both `README.md` and `.gitignore` entries — the generated gitignore is itself not meant to be committed
  - When appending to existing `.gitignore`, add only `README.md` if missing; do NOT self-add `.gitignore` (user may have pre-existing rules they intend to commit)
  - No-op when the required entries are already present
  - Rationale: generated artifacts are AI-orientation files; committing them produces diff noise and inevitable stale-commit drift when contributors forget to regenerate
- **FR:index.summary** (P3): Command MUST print a completion summary to stdout
  - Contents: output path, features count, warnings count, and whether the file was written or already current
  - Format: single line, visible regardless of log level (not routed through the framework logger)
  - MUST distinguish "wrote" from "already current" so callers can tell whether state changed
  - MUST report the count of features missing `description` when non-zero so the problem is visible at call site
- **FR:index.quiet** (P3): Command MUST suppress the summary line and per-spec warnings when the global `-q, --quiet` flag is set
  > - @req FR:cli.global
  - File generation and gitignore management still occur (the flag controls output, not behavior)
  - Exit code unchanged

### FR:pr: Pull Request Command

Developer or AI Agent needs to reconcile a pull request from the CLI so that its labels, assignees, and Autopilot merge follow its live state without AI judgment.

- **FR:pr.@cli** (P2): Interface: `catalyst pr sync [pr-number] [--all] [--dry-run] [--skip-merge] [--skip-checks <names>]`
  > - @req FR:cli.dynamic.positional
  > - @req FR:cli.dynamic.subcommands
- **FR:pr.sync** (P2): CLI MUST run `pr sync` for `catalyst pr` with the same arguments
  > - @req FR:cli.dynamic.subcommands.bare
- **FR:pr.@playbook** (P2): Interface: `src/resources/cli-commands/pr.yaml`
  > - @req FR:pull-request-workflow/reconcile.batch.@playbook
- **FR:pr.skip-merge** (P2): Command MUST NOT merge any PR when `--skip-merge` is set
  - **FR:pr.skip-merge.sync** (P2): Command MUST still reconcile labels and assignees when `--skip-merge` is set
  > - @req FR:pull-request-workflow/reconcile.skip-merge
- **FR:pr.retarget** (P2): Interface: `catalyst pr retarget <pr-number> [--dry-run]`, from `src/resources/cli-commands/pr/retarget.yaml`
  > - @req FR:pull-request-workflow/retarget.@playbook
  > - @req FR:cli.dynamic.subcommands
  - **FR:pr.retarget.alias** (P2): CLI MUST run the retarget command for `catalyst pr-retarget`, and MUST NOT list that name in help
- **FR:pr.help** (P2): CLI MUST list the `pr` subcommands under a "For agents" heading in `catalyst pr --help`
  - **FR:pr.help.sync** (P2): CLI MUST list `sync` as the default subcommand and say that it can merge

### FR:exit: Exit Codes

Developer needs predictable exit codes so that CLI operations can be automated in CI pipelines.

- **FR:exit.codes** (P1): CLI MUST use standard exit codes
  - `0`: Success
  - `1`: General error (playbook failure, runtime error)
  - `2`: Invalid usage/arguments (bad command, missing required input)

### FR:errors: CLI Error Codes

Developer needs clear, actionable error messages so that problems can be diagnosed and fixed quickly.

System MUST throw CatalystError with these codes for CLI-specific errors:

| Code                         | Message                                | Guidance                                                                                      | Exit Code |
| ---------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------- | --------- |
| `PlaybookNotFound`           | Playbook "{id}" not found              | Check playbook ID or specify the full path. Run `catalyst run --help` to see discovery paths. | 1         |
| `InvalidInput`               | Invalid input format: "{value}"        | Playbook inputs must be in key=value format. Example: `--input name=value`                    | 2         |
| `MissingPlaybookId`          | No playbook ID provided                | Usage: `catalyst run <playbook-id> [--input key=value...]`                                    | 2         |
| `PlaybookExecutionFailed`    | Playbook "{id}" failed: {reason}       | Check playbook output above for details.                                                      | 1         |
| `InvalidPriority`            | Invalid priority: "{value}"            | Priority must be one of: P1, P2, P3, P4, P5                                                   | 2         |
| `TraceabilityAnalysisFailed` | Traceability analysis failed: {reason} | Check output above for details.                                                               | 1         |

- **FR:errors.format** (P2): CLI MUST display errors in stack-trace style format
  - Each error shows: `{message} ({code})`
  - Nested errors display indented with `↳` prefix to show causation chain
  - Guidance text appears on a separate line below the error chain
  - Example output:

    ```text
    Playbook "hello" failed: The hello command failed (PlaybookExecutionFailed)
      ↳ The hello command failed (WrappedFailure)
        ↳ This is a test error message (TestError)

    Check playbook output above for details.
    ```

Note: These codes extend the error-handling feature. Other errors (e.g., `PlaybookNotFound` from PlaybookProvider) pass through unchanged.

> - @req FR:error-handling/catalyst-error

### Non-functional Requirements

- **NFR:compat.node** (P1): CLI MUST work with Node.js >= 18
- **NFR:compat.platforms** (P2): CLI MUST work on macOS, Linux, and Windows
- **NFR:compat.terminals** (P3): CLI MUST work in common terminals (bash, zsh, fish, PowerShell, cmd)
- **NFR:perf.startup** (P3): CLI MUST start in under 500ms for `--help` and `--version`
- **NFR:ux.colors** (P4): CLI SHOULD use colors for emphasis (respects `NO_COLOR` env var)
- **NFR:ux.progress** (P4): CLI SHOULD show progress for long-running operations (spinner for TTY, logs for non-TTY)
- **NFR:test.unit** (P2): CLI module MUST have unit tests for argument parsing
- **NFR:test.integration** (P2): CLI module MUST have integration tests for playbook execution

## Data Model

None

## Architecture Constraints

- **Fail fast with guidance**: Commands MUST fail immediately when inputs are invalid, but error messages MUST explain what went wrong and how to fix it.
- **Human-first output**: Default output optimizes for human readability. Machine output (`--json`) available for piping.
- **Minimal surface area**: Start with the smallest useful CLI. Add commands only when underlying features are ready.

## External Dependencies

None
