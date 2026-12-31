# Design Decisions: Reactor Queue

## The queue replaces the owner's PR board

- **Decision**: The queue holds the board's rules: scope, twelve attention groups, group order, and each group's sort key. Every reader shows the same board.
- **Date**: 2026-12-06
- **Why**: The owner runs their day from a PR board, and Reactor has to replace it. A queue simpler than the board would leave the board in use.
- **Rejected**: A flat ranked list. It had no groups, no live test lane, no Autopilot lanes, and no way to show the owner's saved actions.
- **Evidence**: Owner's PR board requirements; [PR 353](https://github.com/Xerilium/catalyst/pull/353) review.

## One priority score orders each group, the ranked list, and the sweep

- **Decision**: Group order stays. Inside a group, one score orders rows: milestone, importance, own readiness, other readiness, time, age. A blocker takes the best score of what it blocks.
- **Date**: 2026-12-30
- **Why**: The owner ships by release. A small PR of a later release must not go before the work of the next one.
- **Rejected**: A weighted sum, where small parts can outweigh the milestone. An AI judgment of readiness, which is not repeatable. A sort key for each group, which gave the sweep a different order than the board.
- **Evidence**: Owner approval of the score.

## Own Autopilot PRs show in two groups

- **Decision**: The owner's Autopilot PRs show in Autopilot needs sweep and Autopilot needs review. A stuck one shows in the sweep group and in the stalled count.
- **Date**: 2026-12-06
- **Why**: The board shows them, and "needs sweep" is how the owner finds a stuck one.
- **Rejected**: Hiding them. The owner could not tell a stuck PR from a finished one.
- **Evidence**: Owner's PR board requirements.

## An unreviewed PR shows in Needs review

- **Decision**: A PR with no agent review of its current head shows in Needs review with an ETA, and moves to another group when a report arrives.
- **Date**: 2026-12-06
- **Why**: The board starts the review and shows when it ends. A hidden PR looks like a lost PR. A head-bound report still makes a stale verdict fall away when new commits land.
- **Rejected**: Dropping it until a review exists.
- **Evidence**: Owner's PR board requirements.

## The queue has no Catalyst CLI command

- **Decision**: The queue ships its own bin. `catalyst pr queue` and the `CATALYST_QUEUE_BIN` setting are cut.
- **Date**: 2026-12-06
- **Why**: The Catalyst CLI is for one repo. The queue reads every repo the owner touches, so it cannot be a repo-local command.
- **Rejected**: Routing `catalyst pr queue` to the library. It put a cross-repo command in a repo-local CLI and needed a setting to find the library.
- **Evidence**: [PR 353](https://github.com/Xerilium/catalyst/pull/353) review.

## Each row carries one action word and short text

- **Decision**: The action is the only next-step word on a row. Reason has fewer than 10 words. Markdown shows title in 5 words or fewer.
- **Date**: 2026-12-03
- **Why**: The first slice also carried a status word (Approve, Review, Decide, Unblock) beside the action, so one next step had two names. The action already says what to do first (Approve, then Decide), and the reason says why.
- **Rejected**: Keeping status and dropping action. Minutes and order come from the action, so the action is the one that does work.
- **Evidence**: [PR 353](https://github.com/Xerilium/catalyst/pull/353) review item 7.

## The list is called the queue, not needs

- **Decision**: The ordered list of PRs that wait on the owner is the queue. Feature, CLI, API route, types, and UI copy all say queue. `pr` stays only where it names the existing `catalyst pr` command group.
- **Date**: 2026-12-03
- **Why**: "Needs" was a verb, a noun, and a prefix at once (needs list, needs rows, needs command). One noun names one idea.
- **Rejected**: Keeping `needs`. It read as the persona's wants, not as a list of work.
- **Evidence**: [PR 353](https://github.com/Xerilium/catalyst/pull/353) review.

## Scenarios are user goals; requirements sit under the goal they serve

- **Decision**: Scenarios are "see what to do now", "know what each PR needs from me", "see only PRs that matter to me", "give each row what the board shows", "read what the AI found", "see why a PR is hidden", and "set my own rules". Reading and signing in to GitHub belong to the GitHub connection feature.
- **Date**: 2026-12-06
- **Why**: Spec guidance: one observable unit of behavior per scenario, and a detail is an FR under its scenario. The reader is its own responsibility.
- **Rejected**: Layer groupings (rules, gate, rows, command, reader) that split one goal across scenarios and repeated the same requirement.
- **Evidence**: `feature-context` spec, `FR:spec.scenarios.coverage`.

## Hidden by an app rule is shown; hidden by the owner stays hidden

- **Decision**: Another person's draft, another person's PR the owner approved, a focus-repo PR the owner did not touch, and a PR that does not ask the owner go into one group, Others' PRs, with the reason on the row. Only `queue.exclude` and `queue.exclude-repos` keep a PR off the list, and they win. `queue.show-others=false` hides the group. Own PRs with a live validation checklist go to Needs live test with no label write.
- **Date**: 2026-12-16
- **Why**: A rule the app owns must not hide a PR with no way to see it. The owner decides exclusions, so those stay silent.
- **Rejected**: Keeping the not-shown count in the footer (explanation, no way in). Writing the live test label from the app (an outward write).
- **Evidence**: Owner feedback, 2026-12-16.
- **Stalled measure**: Own non-draft, non-paused PR, no active agent session, no report on its head, quiet over 1 hour, with a failing check, a merge conflict, or a thread that waits for a reply. A host that misses an agent session shows a false stall.

## The queue owns the saved action and comment shapes

- **Decision**: `FR:$pr-action` and `FR:$pr-comment` live in the queue spec. Actions, the board page, and the sweep driver cite them there. Each Reactor spec cites only features below it: queue, then GitHub connection, queue feed, actions, board page, app, sweep driver.
- **Date**: 2026-12-17
- **Why**: The queue reads these marks to place rows, and `PrAction` already lives in `packages/queue/src/schema.ts`. With the shapes in actions, queue and actions cited each other, which made a cycle.
- **Rejected**: Listing each cited feature as a dependency (cycles: queue and actions, queue and GitHub connection, board page and app, actions and sweep driver). A shared Reactor contracts feature (one more spec for two shapes).
- **Evidence**: `tests/unit/traceability/conventions/dependency-enforcement.test.ts`.
