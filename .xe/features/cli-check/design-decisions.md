# Design Decisions: CLI Check

## Rules start at warning, not error

**Decision**: A rule with no configured severity reports as `warning`; a repo opts a rule into `error` in `.xe/config/catalyst.json`. A rule may declare its own default instead; see the rollout merge gate below.

**Date**: 2026-10-22

**Why**: Existing specs predate every rule, so an `error` default would fail the first run in any repo. Per-rule severity lets a repo tighten one rule at a time, as `catalyst traceability` already does.

**Rejected**:

- **Pinned per-file finding counts that only shrink** (allytehq/finops-hubs PR 893): adoption works without it, and it adds a generated list every repo must keep in sync.
- **`error` by default**: breaks adoption on day one.

**Evidence**:

- https://github.com/allytehq/finops-hubs/pull/893 — the spec-shape lint these rules come from

## File-top `@req` links get one rule per comment family

**Decision**: `code.req-file-top` covers languages with `//` and `/* */` comments, which the check reads reliably. `code.req-file-top-other` covers `#` languages, where detection is a looser guess. Both start at `warning`; a repo promotes the first to `error` once its files are retrofitted.

**Date**: 2026-12-17

**Why**: Severity is configured per rule, so "fail on known languages, warn on others" needs two rules. Header comments in existing files carry the links today, so promoting any rule to `error` waits for a retrofit.

**Rejected**:

- **One rule with mixed severity**: the registry has no per-finding severity, and adding it complicates every rule.
- **Checking every file extension**: unknown comment syntax gives false positives that a repo cannot silence without disabling the whole rule.

**Evidence**:

- https://github.com/Xerilium/catalyst/issues/201 — the request

## Committed rollouts fail only when the pull request is ready

**Decision**: Rule `rollout.merge` flags every tracked rollout once the pull request is open and not a draft. A `keep_until` date in rollout frontmatter exempts a file through that date (UTC), but only while it still has an unchecked task outside Final Review. A finished rollout never survives. The rule declares `error` as its default severity, so it fails without any project config.

**Date**: 2026-12-17

**Why**: Rollouts are the per-PR state store, so they are committed while work is in progress. They must still never reach the default branch. Draft is the signal that work is in progress. In GitHub Actions the checkout has no branch, so the loader reads readiness from the event payload first.

**Rejected**:

- **Fail on any pull request**: checks stay red for the whole life of a draft.
- **Keep `warning` as the only default**: every project would ship the merge gate as a warning. A declared default keeps config as the override.
- **One rule for the date and the gate**: a typo in `keep_until` would fail a draft. `rollout.keep-until` is its own rule, so a repo sets its severity apart.
- **Keep `rollout.committed`**: a finished rollout on a draft is now normal, so the rule adds noise. `rollout.merge` covers it.
- **Gate loading on readiness**: hides an invalid `keep_until` until merge time, and makes the rule hard to test.
