# Design Decisions: Config Settings

## One typed config object, no lookup function

**Decision**: Features read settings as `Config.{path}` on one typed object. `Config` loads the working-tree file once, on first use. `createConfig(text)` builds the same object from other text, and `loadConfig(projectRoot)` from another project root.

**Date**: 2026-11-25

**Why**: The object definition is the only place a setting's path, type, and default live. TypeScript checks every path at compile time, so a typo fails the build, not a test. No string keys repeat between a catalog and its callers.

**Rejected**:

- **`getSetting(key, config?, env?)` lookup over a catalog**: repeats each key, and a wrong key fails only at run time.
- **Catalog plus object**: two definitions of the same settings.

**Evidence**:

- https://github.com/Xerilium/catalyst/pull/312 — review asks for a config object, no lookup

## Callers pick the config text; the object never calls Git

**Decision**: Pull request code fetches `.xe/config/catalyst.json` from the base branch itself, then calls `createConfig(text)`.

**Date**: 2026-11-20

**Why**: Pull request settings must come from the PR's base branch, never its head, and a deleted base branch is read at its last commit. That choice belongs to the pull request code. A config module that never calls Git or GitHub stays pure and testable, and serves both sources.

**Rejected**:

- **Config that fetches by ref through `gh`**: couples the core module to GitHub and to one way of reading a deleted branch.
- **Config that always reads the working tree**: would let a PR change the settings that judge it.

## The config object checks only a property's top-level type

**Decision**: A set value with the wrong top-level type takes the default. Inner rules, such as allowed severities or day counts, stay with the feature that owns the property.

**Date**: 2026-11-20

**Why**: Owners already validate inner values, with their own error codes and messages. Moving that into the config object would duplicate rules and change error codes callers rely on.

**Rejected**:

- **Full JSON Schema per property**: more code than today's settings need, and it would move error handling away from the owners.

**Evidence**:

- https://github.com/Xerilium/catalyst/issues/195 — config feature owns the schema

## An invalid config file fails every command

**Decision**: Traceability no longer falls back to defaults when `.xe/config/catalyst.json` is not a JSON object. It fails with `ConfigInvalid`, like `catalyst check` and the Autopilot gates.

**Date**: 2026-11-25

**Why**: A silent fallback drops settings such as `traceability.default` with no message. One bad file now reads the same way in every command.

**Rejected**:

- **Warn and fall back**: the run still ignores the user's settings.

## camelCase property names; 0.4 names still read

**Decision**: File property names are camelCase (`pullRequests.merge.excludeRepos`). Config reads the 0.4 kebab-case name when the new name is not set.

**Date**: 2026-12-09

**Why**: camelCase is the JavaScript convention for JSON config, and `featureDirs` already used it. Release 0.4.1 shipped `pull-requests.merge.never`, `approval-waiver-days`, and `strict-check`. A silent drop of `never` would let Autopilot merge a repository the owner excluded.

**Rejected**:

- **Keep kebab-case**: mixes two styles in one file.
- **Rename with no fallback**: breaks 0.4.1 configs with no error, and fails open for `excludeRepos`.

**Evidence**:

- https://github.com/Xerilium/catalyst/pull/362 — review asks for camelCase and a better name than `never`

## Lower-case enum values

**Decision**: Enum values in settings are lower case (`error`, `warning`, `disable`, `key-value`, `simple`, `custom`). Property names stay camelCase.

**Date**: 2026-12-09

**Why**: Every spec's `traceability` frontmatter already uses these values. Pascal case would change every spec in every repo. JavaScript config tools also use lower-case values (ESLint `"error"`, tsconfig `"commonjs"`).

**Rejected**:

- **Pascal-case enums**: Rewrites all spec frontmatter, and breaks existing configs.

**Evidence**:

- https://github.com/Xerilium/catalyst/pull/362 — review asks about enum casing
