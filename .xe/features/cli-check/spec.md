---
id: cli-check
title: CLI Check
description: CLI command that runs registered document-quality rules and reports findings by configured severity.
dependencies:
  - cli-engine
  - config-settings
  - feature-context
---

<!-- markdownlint-disable single-title -->

# Feature: CLI Check

## Purpose

Catch mechanical document mistakes from the command line, so review time goes to what a document says, not how it is laid out. Rules are registry data under one command; judgment calls stay with reviewers.

## Scenarios

### FR:check: Check Command

Developer or AI Agent needs to run document-quality checks from the CLI so that rule violations surface before review.

- **FR:check.@cli** (P2): Interface: `catalyst check [feature] [--rules <patterns>] [--fix]`
- **FR:check.input** (P2):
  - Feature filter (string) — optional feature ID, nested feature ID, spec path, or wildcard pattern; default all features
  - Rule patterns (string) — optional comma-separated rule IDs or `{namespace}.*` wildcards; default all rules
  - Fix (boolean) — optional; default false
- **FR:check.execute** (P2): Command MUST run every selected, non-disabled rule against the documents in scope
  > - @req FR:cli-engine/traceability.execute
- **FR:check.rules** (P3): Command MUST run only the rules matching `--rules` when it is given
- **FR:check.fix** (P3): Command MUST apply each fixable rule to its documents before reporting when `--fix` is given
  - **FR:check.fix.report** (P3): Command MUST report only the findings left after fixes
- **FR:check.exit** (P1): Command MUST exit non-zero when at least one finding has severity `error`
  > - @req FR:cli-engine/exit.codes
- **FR:check.quiet** (P3): Command MUST honor the global `-q, --quiet` flag by printing only `error` findings
  > - @req FR:cli-engine/cli.global
- **FR:check.json** (P3): Command MUST print findings as JSON when the global `--json` flag is set
  > - @req FR:cli-engine/cli.global
- **FR:check.output** (P2): One line per finding — file, line, severity, rule ID, offending text — then a summary line with finding counts per severity

### FR:registry: Rule Registry

Developer needs rules defined as registry data so that a new check costs one entry, not a new command.

- **FR:registry.id** (P2): Rule ID MUST have the shape `{namespace}.{rule}` in lowercase kebab-case
- **FR:registry.reserved** (P2): Registry MUST NOT register rules under the `traceability` namespace
- **FR:registry.pure** (P2): Rule MUST derive findings from the document content alone
- **FR:registry.fix** (P3): Rule MAY provide a fix that derives corrected content from the document content alone
- **FR:registry.default** (P3): Rule MAY declare `error` or `warning` as its default severity
- **FR:registry.output** (P2): Finding (@req FR:$finding) — one per violation

### FR:severity: Rule Severity

Developer needs per-rule severity in project config so that a repo adopts checks at its own pace.

- **FR:severity.@json** (P2): Interface: `.xe/config/catalyst.json`, key `check.rules`
  > - @req FR:config-settings/$config-check
- **FR:severity.input** (P2): Map from rule ID or `{namespace}.*` pattern to `error`, `warning`, or `disable`
- **FR:severity.default** (P2): Command MUST treat a rule with no matching entry and no declared default as `warning`
  - **FR:severity.default.declared** (P3): Command MUST apply the rule's declared default severity when no entry matches
- **FR:severity.precedence** (P2): Command MUST apply an exact rule ID entry over any wildcard entry
  - **FR:severity.precedence.wildcard** (P3): Command MUST apply the wildcard with the longest prefix when several match and no exact entry exists
- **FR:severity.disable** (P3): Command MUST skip a rule whose severity is `disable`
- **FR:severity.invalid** (P2): Command MUST fail with an `InvalidInput` error naming the entry when a severity is not `error`, `warning`, or `disable`
  > - @req FR:cli-engine/errors.InvalidInput

### FR:spec: Spec Shape Rules

Developer or AI Agent needs spec template mistakes caught mechanically so that review time goes to what a spec says, not how it is laid out.

- **FR:spec.input** (P2): Every `.xe/features/**/spec.md`, as repo-relative path and content
- **FR:spec.fences** (P3): Spec rules MUST ignore lines inside fenced code blocks
- **FR:spec.deprecated** (P3): Spec rules MUST skip deprecated (struck-through) requirements
- **FR:spec.one-req** (P2): Rule `spec.one-req` MUST flag a requirement carrying more than one `MUST`, `SHOULD`, or `MAY`
  > - @req FR:feature-context/spec.scenarios.structure.behaviors.normative.single
- **FR:spec.actor** (P2): Rule `spec.actor` MUST flag a requirement whose actor is the generic "System"
  > - @req FR:feature-context/spec.scenarios.structure.behaviors.normative.actor
- **FR:spec.opener** (P2): Rule `spec.opener` MUST flag a scenario whose first line is not an actor-need-value story
  > - @req FR:feature-context/spec.scenarios.format
  - Form: "<actor> needs to <action> so that <value>"
- **FR:spec.refs** (P2): Rule `spec.refs` MUST flag a requirement ID or `@req` in requirement or scenario prose, outside code spans
  > - @req FR:feature-context/spec.scenarios.deps.format.blockquote
  - **FR:spec.refs.entity-type** (P3): Rule `spec.refs` MUST allow the entity type note `(@req FR:$entity)` in slot content
- **FR:spec.req-position** (P2): Rule `spec.req-position` MUST flag an `@req` blockquote that is not directly under its requirement at the requirement's content indent
  > - @req FR:feature-context/spec.scenarios.deps.format.blockquote
  - **FR:spec.req-position.fix** (P3): Rule `spec.req-position` MUST fix by moving each `@req` blockquote directly under its requirement at the content indent
- **FR:spec.slots** (P2): Rule `spec.slots` MUST flag `MUST`, `SHOULD`, or `MAY` on an interface, input, output, or schema requirement
  > - @req FR:feature-context/spec.scenarios.structure.data-model
- **FR:spec.output-nested** (P2): Rule `spec.output-nested` MUST flag a requirement with `MUST`, `SHOULD`, or `MAY` nested under an `output` requirement
  > - @req FR:feature-context/spec.scenarios.structure.output.leaf
- **FR:spec.output-last** (P2): Rule `spec.output-last` MUST flag a requirement that follows the `output` requirement within a scenario
  > - @req FR:feature-context/spec.scenarios.structure.output.last
- **FR:spec.description** (P2): Rule `spec.description` MUST flag a spec whose frontmatter description is missing or longer than 120 characters
  > - @req FR:feature-context/spec.frontmatter
- **FR:spec.instructions** (P2): Rule `spec.instructions` MUST flag a leftover `[INSTRUCTIONS]` template block outside code spans
  > - @req FR:feature-context/spec.template
- **FR:spec.placeholder** (P2): Rule `spec.placeholder` MUST flag an unfilled template placeholder in the body or frontmatter
  > - @req FR:feature-context/spec.template
- **FR:spec.sections** (P2): Rule `spec.sections` MUST flag a spec missing the Purpose, Scenarios, Data Model, Architecture Constraints, or External Dependencies section
  > - @req FR:feature-context/spec.purpose
  > - @req FR:feature-context/spec.scenarios
  > - @req FR:feature-context/spec.data-model
  > - @req FR:feature-context/spec.constraints
  > - @req FR:feature-context/spec.dependencies
- **FR:spec.deps-sorted** (P3): Rule `spec.deps-sorted` MUST flag frontmatter `dependencies` not in ASCII order
  > - @req FR:feature-context/spec.frontmatter.dependencies
  - **FR:spec.deps-sorted.fix** (P3): Rule `spec.deps-sorted` MUST fix by sorting the list in place
- **FR:spec.ste-sentence** (P3): Rule `spec.ste-sentence` MUST flag a requirement longer than 20 words or with more than one sentence
  > - @req FR:feature-context/spec.ste.sentence
- **FR:spec.ste-rationale** (P3): Rule `spec.ste-rationale` MUST flag a requirement containing "so that", "so", "rather than", "because", or "in order to"
  > - @req FR:feature-context/spec.ste.rationale

### FR:rollout: Rollout Rules

Developer or AI Agent needs committed rollout plans caught before merge so that working files never land on the default branch.

- **FR:rollout.input** (P2):
  - Rollouts — every git-tracked `.xe/rollouts/rollout-*.md`, as repo-relative path and content; untracked rollouts are not in scope
  - Pull request ready (boolean) — true when the pull request for the current branch is open and not a draft; read from the GitHub Actions event payload when present, else `gh pr view`; false when neither finds one
  - Today (string) — current UTC date, `YYYY-MM-DD`
- **FR:rollout.blueprint** (P2): Command MUST leave `rollout-blueprint.md` out of the rollouts it checks
  - Rationale: The blueprint rollout is tracked on the default branch by design.
- ~~**FR:rollout.committed**~~: [deprecated: FR:rollout.merge] Rule `rollout.committed` MUST flag a document with no unchecked task outside the Final Review section
- **FR:rollout.merge** (P1): Rule `rollout.merge` MUST flag each rollout when the pull request is ready
  > - @req FR:feature-context/rollout.ephemeral.merge
  - **FR:rollout.merge.draft** (P2): Rule `rollout.merge` MUST NOT flag a rollout when the pull request is not ready
    > - @req FR:feature-context/rollout.ephemeral.commit
  - **FR:rollout.merge.keep** (P2): Rule `rollout.merge` MUST NOT flag a rollout whose `keep_until` date is today or later and that has an unchecked task outside the Final Review section
    > - @req FR:feature-context/rollout.ephemeral.merge.keep
    - **FR:rollout.merge.keep.complete** (P2): Rule `rollout.merge` MUST flag a rollout with no unchecked task outside the Final Review section, whatever its `keep_until` date
      - Rationale: A finished rollout must not survive on the default branch.
  - **FR:rollout.merge.message** (P2): Rule `rollout.merge` MUST tell the developer to remove the rollout file before merging
  - **FR:rollout.merge.severity** (P1): Rule `rollout.merge` MUST declare `error` as its default severity
- **FR:rollout.keep-until** (P3): Rule `rollout.keep-until` MUST flag a `keep_until` value that is not a real `YYYY-MM-DD` date, whether or not the pull request is ready
  > - @req FR:feature-context/rollout.frontmatter.keep-until
  - Rule `rollout.keep-until` has no declared default severity, so it reports as `warning`; an invalid date never exempts a rollout from `rollout.merge`.

### FR:code: Code Rules

Developer or AI Agent needs `@req` links in code and tests checked so that each link points to the lowest block it covers.

- **FR:code.input** (P2): Every git-tracked text file in any language under the traceability `paths.code` and `paths.test` settings (@req FR:config-settings/$config-paths), minus `paths.exclude`, as repo-relative path and content
- **FR:code.filter** (P3): Command MUST leave code files out of scope when a feature filter is given
- **FR:code.req-file-top** (P2): Rule `code.req-file-top` MUST flag an `@req` link in a file's opening comment written with `//` or `/* */`
  - **FR:code.req-file-top.entity** (P3): Rule `code.req-file-top` MUST allow an `@req` link in a comment that sits directly on a declaration
- **FR:code.req-file-top-other** (P3): Rule `code.req-file-top-other` MUST flag an `@req` link in a file's opening comment written with any other comment syntax
  - Examples: `#`, `--`, `;`, `%`, `<# #>`, and `<!-- -->`.
  - **FR:code.req-file-top-other.entity** (P3): Rule `code.req-file-top-other` MUST allow an `@req` link in a comment that sits directly on a declaration
- **FR:code.output** (P2): Finding (@req FR:$finding) — one per file-top `@req` link, with `line` set to the link's line

### FR:pr-title: Pull Request Title Rule

Developer or AI Agent needs the pull request title checked so that titles stay machine-readable and name a real feature.

- **FR:pr-title.input** (P2):
  - Pull request title (string) — title of the pull request for the current branch, read from the GitHub Actions event payload when present, else `gh pr view`
  - Feature IDs (string[]) — every feature ID under `.xe/features`
  - Allowed scopes (string[]) — optional `check.prTitleScopes` from `.xe/config/catalyst.json`; default `[]`
- **FR:pr-title.skip** (P2): Command MUST skip the pull request rules silently when the PR lookup fails or finds nothing
  - Silently: no finding and no error.
- **FR:pr-title.filter** (P3): Command MUST leave the pull request title out of scope when a feature filter is given
- **FR:pr-title.format** (P2): Rule `pr.title-format` MUST flag a title that is not `type(scope): subject` with a conventional commit `type`
- **FR:pr-title.subject** (P3): Rule `pr.title-subject` MUST flag a subject that does not start with an uppercase letter
- **FR:pr-title.clean** (P3): Rule `pr.title-clean` MUST flag a title carrying an emoji or an AI prefix such as `[AI]` or `[Catalyst]`
  - An AI prefix is not a `pr.title-format` finding, so one defect raises one finding
- **FR:pr-title.scope** (P2): Rule `pr.title-scope` MUST flag a scope that is not a feature ID
  - **FR:pr-title.scope.strict** (P3): Rule `pr.title-scope` MUST accept no scope outside the feature IDs by default (`ci`, `deps`, and `docs` are types)
  - **FR:pr-title.scope.allow** (P3): Rule `pr.title-scope` MUST also accept each scope in `check.prTitleScopes`, for repos whose standards name extra scopes
- **FR:pr-title.output** (P2): Finding (@req FR:$finding) — one per violation, with `file` `pull-request` and `line` 1

### FR:ui: UI Consistency Rules

Developer or AI Agent needs UI drift caught mechanically so that new UI reuses shared components and design tokens instead of ad-hoc builds.

- **FR:ui.input** (P2): Code files that hold markup or styles, matched by extension: `css`, `scss`, `sass`, `less`, `styl`, `pcss`, `tsx`, `jsx`, `vue`, `svelte`, `astro`, `html`, `htm`, `xaml`, `cshtml`, or `razor`
  - The list lives in one pattern in the UI rule file. Update the pattern and this list together.
  - Rule `ui.canonical` reads every code file.
- **FR:ui.tests** (P2): UI rules MUST skip test files
- **FR:ui.allow** (P3): UI rules MUST skip a line that carries `ui-allow`
- **FR:ui.color** (P1): Rule `ui.hardcoded-color` MUST flag a hex, `rgb()`, or `hsl()` color literal that is not in a token definition
  - **FR:ui.color.tokens** (P2): Rule `ui.hardcoded-color` MUST allow a literal in a custom property definition or a token file
    - A token file has a stem of `token(s)` or `theme`, or sits in a `token(s)` or `theme` folder.
  - **FR:ui.color.severity** (P2): Rule `ui.hardcoded-color` MUST declare `error` as its default severity
- **FR:ui.glyph** (P2): Rule `ui.glyph-icon` MUST flag a string or element whose whole content is one text glyph or emoji
  - A glyph is an arrow, shape, dingbat, symbol, or emoji used as an icon, such as `▾`, `⚠`, `✓`, or `×`.
- **FR:ui.icon-label** (P2): Rule `ui.icon-button-label` MUST flag a self-closing button with an `icon` prop and no `aria-label`, `title`, or enclosing tooltip
- **FR:ui.canonical** (P2): Rule `ui.canonical` MUST flag each line that matches a `check.canonical` pattern in a file outside the entry's allowed paths
  - **FR:ui.canonical.input** (P2): Canonical entries — optional `check.canonical` from `.xe/config/catalyst.json`; default `{}`
    - Each entry maps a regular expression to the shared component to use, or to an object with `use` and `allow` (path globs).
  - **FR:ui.canonical.message** (P2): Rule `ui.canonical` MUST name the shared component in each finding
  - **FR:ui.canonical.invalid** (P2): Command MUST fail with an `InvalidInput` error naming the entry when a canonical entry is not valid
    > - @req FR:cli-engine/errors.InvalidInput
- **FR:ui.output** (P2): Finding (@req FR:$finding) — one per violation

## Data Model

- **FR:$finding** (P2): **`Finding`** — One rule violation in one document.
  - `file` (string) — Repo-relative POSIX path, or `pull-request` for the pull request title
  - `line` (number) — 1-based line number
  - `rule` (string) — Rule ID, `{namespace}.{rule}`
  - `severity` (string) — Resolved severity
    - Allowed: error, warning
  - `text` (string) — Offending text, trimmed to 100 characters

## Architecture Constraints

None.

## External Dependencies

None.
