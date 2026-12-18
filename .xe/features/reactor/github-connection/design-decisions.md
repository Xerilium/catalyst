# Design Decisions: Reactor GitHub Connection

## Sign-in uses the existing `gh` session

- **Decision**: v1 reads `GITHUB_TOKEN`, then `gh auth token`. A missing token shows the library's message with a retry button.
- **Date**: 2026-12-03
- **Why**: An in-app sign-in button needs a device flow, which needs a registered OAuth app that nobody has decided on.
- **Rejected**: An in-app device flow.
- **Evidence**: [GitHub device flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow).

## Reactor needs its own GitHub App before it ships to customers

- **Decision**: Register one GitHub App for Reactor and sign in with its device flow. Reads and the owner's own actions use the owner's user token. Anything Reactor posts as itself uses the app's installation token. Until the installer ships, `gh` stays the sign-in.
- **Date**: 2026-12-06
- **Why**: Customers on the installer have no `gh` CLI, so `gh auth token` cannot be their sign-in. A GitHub App gives per-repo permissions the owner can see, short-lived tokens, and an identity that shows "via Reactor" on what Reactor does. An app also gives the bot identity that `pull-request-workflow` feedback already asks for.
- **Rejected**:
  - An OAuth app. It asks for broad scopes and its tokens never expire.
  - A personal access token the customer pastes in. It breaks the no-token-to-set rule.
  - The app identity for reads alone. An installation token cannot search the owner's review requests across their repos.
- **Evidence**: [GitHub Apps vs OAuth apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/differences-between-github-apps-and-oauth-apps); [Device flow for GitHub Apps](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app#using-the-device-flow-to-generate-a-user-access-token).

## CI is fetched apart from the PR search

- **Decision**: The reader pages the search in small pages, then reads check runs per PR.
- **Date**: 2026-12-03
- **Why**: GitHub GraphQL times out on large status rollups, so CI is a separate read.
- **Rejected**: One GraphQL query with the status rollup.
- **Evidence**: [GitHub GraphQL resource limits](https://docs.github.com/en/graphql/overview/resource-limitations).

## Rate limits stop the read

- **Decision**: A rate limit answer ends the read with the reset time and is never retried.
- **Date**: 2026-12-03
- **Why**: A retry loop spends the quota that is already gone and keeps the account limited longer.
- **Rejected**: Backing off and retrying. It hides the limit from the owner, who needs the retry time.
- **Evidence**: [GitHub REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).

## Reads are conditional and searches run one at a time

- **Decision**: The reader keeps each REST answer with its `ETag` for the life of the host and sends `If-None-Match` on the next read. It sends search requests one at a time.
- **Date**: 2026-12-03
- **Why**: GitHub does not count a `304` against the quota, and an unchanged PR costs two REST reads each refresh. Search allows 30 requests a minute, and parallel searches trip the secondary limit.
- **Rejected**: Skipping the head read of PRs whose `updatedAt` is unchanged. Checks and reviews can change without it.
- **Evidence**: [GitHub conditional requests](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate).

## Reads are per repo, gated, and timed by CI

- **Decision**: The host reads per repo, not per PR. A due repo costs one conditional REST read of its most recently updated PR; a `304` with no running CI ends there. Otherwise one GraphQL request for each group of 4 repos returns every open PR with the fields that show a change, including the CI rollup state. Full facts and CI are read only for PRs whose fields changed. A repo with running CI is checked near the expected finish, from check durations learned per repo. A quiet repo climbs a ladder (1 check at 5 minutes after a change, 2 at 15, 3 at 30, 4 at 45) to a 60-minute cap and is never dropped; a repo that changes rarely skips rungs, and a repo with CI or an agent running stays at 5 minutes. A wake from sleep, a late timer, or app focus checks every stale repo at once.
- **Date**: 2026-12-17
- **Why**: The per-PR read cost about 1400 requests and 210 GraphQL points for 287 PRs in 17 repos, took over 3 minutes, and hit the rate limit 4 times in one day. A `304` is free on the primary quota, and the rollup state shows CI changes that do not move `updatedAt`.
- **Supersedes**: "Skipping the head read of PRs whose `updatedAt` is unchanged" in "Reads are conditional". The fields now include the rollup state, mergeable, review decision, and unresolved threads, so CI and review changes still show.
- **Rejected**:
  - PR 421 "then stop" after 7 days of no activity, and any ladder that ends. A stopped poll misses updates after a quiet time or a sleep.
  - PR 421 steps of hours to days. An idle repo costs about nothing with the `304` gate, so long steps only delay updates.
  - Rollup contexts in the summary. They are slow on large repos; only the rollup state is read, and check runs stay a REST read.
- **Evidence**: Host log 2026-12-18 (1400 requests, 183-205 s a read); GraphQL dry runs (20 PRs full read 14 points; 2 repos, 140 PRs summary 6 points); [GitHub conditional requests](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate).

## A failed head read hides one PR

- **Decision**: A head read that fails for a reason other than a rate limit leaves that PR hidden. The queue still loads.
- **Date**: 2026-12-03
- **Why**: One bad PR should not blank the owner's queue. A rate limit still stops the read, because every later read would fail the same way.
- **Rejected**: Failing the whole queue. It hides every other PR behind one error.
- **Evidence**: [PR 353](https://github.com/Xerilium/catalyst/pull/353) round 3 flag on `detail()`.
