# Design Decisions: pr-state

## PR state lives in one PR comment, not in the repository

**Decision**: Store each PR's state in one PR conversation comment, edited in place.

**Date**: 2026-12-17

**Why**: Cloud sessions and outside programs often have no checkout. A comment needs only the GitHub API, reviewers see it on the PR, and it goes away with nothing to clean up in the repository.

**Rejected**: A file in the PR branch (needs a checkout and a commit per write, and pollutes the diff); the PR body (the author owns it, and edits clash with theirs); a new comment per write (spams the PR and makes "current state" ambiguous); an outside store (a new service to run and secure).

## Hidden JSON is the source of truth; the markdown is a view

**Decision**: Keep the state as JSON in a hidden HTML comment at the end of the body. Render a readable markdown view above it. Readers parse only the JSON.

**Date**: 2026-12-17

**Why**: Idempotent merges need stable item IDs and typed fields. Markdown cannot carry them reliably, and people may edit it. The view costs space, so the body budget covers both.

**Rejected**: Markdown sections with per-section markers (no stable IDs, fragile to human edits); JSON only (reviewers cannot read it).

## Trust a state comment only from a repository insider or a bot

**Decision**: A reader takes the oldest marker comment whose author association is `OWNER`, `MEMBER`, or `COLLABORATOR`, or whose author is a bot.

**Date**: 2026-12-17

**Why**: Anyone who can comment on a PR can paste the marker. Trusting any marker lets an outsider plant false decisions that agents then act on. Limiting to the current `gh` user would break the shared, multi-writer contract.

**Rejected**: Marker only (spoofable); current user only (each tool would see a different state).

## Concurrency uses read, merge, re-check, write, verify

**Decision**: A writer reads the comment, merges its patch, reads again just before the edit, merges again when `updated_at` changed, writes, then reads back to confirm its revision. It retries up to 3 times.

**Date**: 2026-12-17

**Why**: GitHub issue comment edits have no ETag or conditional update, so a stale write cannot be rejected by the server. Section-level, item-level merges keep both writers' changes in the common case.

**Rejected**: ETag or `If-Match` (not supported for comment edits); plain last-write-wins (silently drops a concurrent writer's items).

## The CLI and format doc are the contract; no library export yet

**Decision**: Outside tools use `catalyst pr-state` (JSON in, JSON out) or the documented format. The package does not export a library entry point.

**Date**: 2026-12-17

**Why**: The CLI and the format work from any language. A Node export adds a public API surface to keep stable before anyone needs it.

**Rejected**: A package `exports` entry for the format library (YAGNI until a Node consumer needs it in-process).
