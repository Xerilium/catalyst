# CLI Conventions

Conventions for command-line interfaces in Catalyst projects. Tooling enforces them.

## Preview flag

- Name the flag that previews work without making changes `--dry-run` (engine mode, option, and workflow input: `dry-run`, `dryRun`, `dry_run`)
  - It matches git, kubectl, npm, helm, and rsync, so people and agents expect it
- NEVER add `--what-if`, `--preview`, `--rehearsal`, or similar names
  - Catalyst keeps `--what-if` only as a deprecated alias of `--dry-run` that prints a warning
- Inside PowerShell code, `-WhatIf` is the only form the language supports; use it there and nowhere else
- A command that has an optional pack-only or validate-only gate names it for what it does (`pack_only`), never `dry_run`
