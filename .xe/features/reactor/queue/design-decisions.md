# Design Decisions: Reactor Queue

## Rows rank by owner minutes, with changed spec lines adding minutes

- **Decision**: One flat order by minutes. Changed spec lines add one minute per 20 lines (`FR:policy.defaults.rate`), so spec-heavy PRs sort later.
- **Date**: 2026-12-03
- **Why**: The owner said spec-heavy PRs take longest to review and asked for a quick-win list, fewest minutes first. The rate is a policy default so the order is testable.
- **Rejected**: Project-first order. The owner asked for one flat list, so project order only breaks ties.
- **Evidence**: Owner requirements for Reactor, quoted in the Why line; [PR 353](https://github.com/Xerilium/catalyst/pull/353).

## Each row carries one action word and short text

- **Decision**: The action is the only next-step word on a row. Reason has fewer than 10 words. Markdown shows title in 5 words or fewer.
- **Date**: 2026-12-03
- **Why**: The first slice also carried a status word (Approve, Review, Decide, Unblock) beside the action, so one next step had two names. The action already says what to do first (Approve, then Decide), and the reason says why.
- **Rejected**: Keeping status and dropping action. Minutes and order come from the action, so the action is the one that does work.
- **Evidence**: [PR 353](https://github.com/Xerilium/catalyst/pull/353) review item 7.

## Own Autopilot PRs and others' waits never show

- **Decision**: The gate drops own Autopilot PRs and PRs another person holds. Stuck Autopilot PRs show only as the `stalled` count.
- **Date**: 2026-12-03
- **Why**: The owner asked for no Autopilot rows and no waiting-on-others chatter. A stuck Autopilot PR would be an exception, so it becomes a count.
- **Rejected**: A row for each stuck Autopilot PR with its exact blocker. The owner's no-Autopilot-rows rule wins.
- **Evidence**: Owner requirements for Reactor, quoted in the Why line.

## An agent review of the current head gates every row

- **Decision**: A PR shows only when a prefixed review covers its head commit, or a report record names the head.
- **Date**: 2026-12-03
- **Why**: The owner asked to re-verify each PR before any ask. A head-bound review makes a stale row drop out when new commits land.
- **Rejected**: Any prefixed issue comment counts. Issue comments carry no commit, so they cannot prove the head was read.
- **Evidence**: Owner requirements for Reactor, quoted in the Why line.

## CI is fetched apart from the PR search

- **Decision**: The reader pages the search in small pages, then reads check runs per PR.
- **Date**: 2026-12-03
- **Why**: GitHub GraphQL times out on large status rollups, so CI is a separate read.
- **Rejected**: One GraphQL query with the status rollup.
- **Evidence**: [GitHub GraphQL resource limits](https://docs.github.com/en/graphql/overview/resource-limitations).

## The list is called the queue, not needs

- **Decision**: The ordered list of PRs that wait on the owner is the queue. Feature, CLI, API route, types, and UI copy all say queue. `pr` stays only where it names the existing `catalyst pr` command group.
- **Date**: 2026-12-03
- **Why**: "Needs" was a verb, a noun, and a prefix at once (needs list, needs rows, needs command). One noun names one idea.
- **Rejected**: Keeping `needs`. It read as the persona's wants, not as a list of work.
- **Evidence**: [PR 353](https://github.com/Xerilium/catalyst/pull/353) review.

## `catalyst pr queue` is the only command

- **Decision**: `pr queue` is the one documented command. The `pr needs` alias is cut.
- **Date**: 2026-12-03
- **Why**: The alias kept the overloaded word "needs" and no script depends on it, because the command is new in this PR.
- **Rejected**: Keeping `pr needs` for old scripts. There are none to protect.
- **Evidence**: [PR 353](https://github.com/Xerilium/catalyst/pull/353) review.

## Scenarios are user goals; requirements sit under the goal they serve

- **Decision**: Scenarios are "see what to do now", "see only PRs that wait on me", "see why a PR is hidden", "set my own rules", and "trust the queue". Rules, gate, rows, and reader plumbing are not scenarios. Reader plumbing sits in Architecture Constraints.
- **Date**: 2026-12-03
- **Why**: Spec guidance: one observable unit of behavior per scenario, and a detail is an FR under its scenario. The owner sees only the sign-in message and the reset time of the reader.
- **Rejected**: Layer groupings (rules, gate, rows, command, reader) that split one goal across scenarios and repeated the same requirement.
- **Evidence**: `feature-context` spec, `FR:spec.scenarios.coverage`.

## Rate limits stop the read

- **Decision**: A rate limit answer ends the read with the reset time and is never retried. Conditional requests (`ETag`) are cut from the MVP.
- **Date**: 2026-12-03
- **Why**: A retry loop spends the quota that is already gone and keeps the account limited longer.
- **Rejected**: Backing off and retrying. It hides the limit from the owner, who needs the retry time.
- **Evidence**: [GitHub REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).

## Follow-ups left out of the first slice

- **Decision**: These are cut from the MVP and wait for a later slice: project glyphs in markdown, a status word and emoji beside the action, and a read progress feed.
- **Date**: 2026-12-03
- **Why**: The MVP answers "what must I do now, in order". Each is extra for that goal.
- **Rejected**: Shipping them now. Extra requirements still cost tests and review. No P3 rows remain, because a row that matters is P1 or P2 and the rest wait.
- **Evidence**: [PR 353](https://github.com/Xerilium/catalyst/pull/353) review items 8, 9, and 10.

## Reads are conditional and searches run one at a time

- **Decision**: The reader keeps each REST answer with its `ETag` for the life of the host and sends `If-None-Match` on the next read. It sends search requests one at a time.
- **Date**: 2026-12-03
- **Why**: GitHub does not count a `304` against the quota, and an unchanged PR costs two REST reads each refresh. Search allows 30 requests a minute, and parallel searches trip the secondary limit.
- **Rejected**: Skipping the head read of PRs whose `updatedAt` is unchanged. Checks and reviews can change without it.
- **Evidence**: [GitHub conditional requests](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate).

## A failed head read hides one PR

- **Decision**: A head read that fails for a reason other than a rate limit leaves that PR hidden. The queue still loads.
- **Date**: 2026-12-03
- **Why**: One bad PR should not blank the owner's queue. A rate limit still stops the read, because every later read would fail the same way.
- **Rejected**: Failing the whole queue. It hides every other PR behind one error.
- **Evidence**: PR 353 round 3 flag on `detail()`.
