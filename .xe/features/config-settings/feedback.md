# Feedback: Config Settings

## `pullRequests.merge.loop` options

- Idea: Replace the boolean with `Always`, `MissingCodeOwners` (default), or `Never`.
  - `Always` runs the loop on every PR, regardless of code owners.
  - A later value could bypass code owners for PRs not reviewed within a set period (e.g., 7 days).
- Not needed now: a boolean covers today's use.
