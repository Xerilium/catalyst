# Design Decisions: Reactor UI

## Each row shows the action word alone

- **Decision**: A row shows its action word and no second status word or emoji.
- **Date**: 2026-12-03
- **Why**: The owner acts first on Approve rows and Decide rows with one-word acks. The action word already names those rows, so a status beside it gave one step two names.
- **Rejected**: A status emoji beside the action. One vocabulary is simpler.
- **Evidence**: [PR 353](https://github.com/Xerilium/catalyst/pull/353) review item 7.

## The primary button opens the PR; it does not act on GitHub

- **Decision**: The action button opens the PR through the host. No host action writes to GitHub in this slice.
- **Date**: 2026-12-03
- **Why**: Approve, add Autopilot, and answer a Decide thread all happen on GitHub, and agents never add Autopilot. The owner allows no merge, approve, or close in any host.
- **Rejected**: A one-click "Enable Autopilot" label write. It needs GitHub write access and the owner's go-ahead, so it waits for a later slice.
- **Evidence**: Owner requirements for Reactor, quoted in the Why line.

## Stuck work is a footer count, not a row

- **Decision**: Stalled work shows as one footer line, never a row.
- **Date**: 2026-12-03
- **Why**: The owner asked for no merge, count, or progress noise and for short lists. One footer line keeps stalled work visible.
- **Rejected**: A row for each stuck Autopilot PR with its exact blocker.
- **Evidence**: Owner requirements for Reactor, quoted in the Why line.

## React, not Preact

- **Decision**: The page is written in React 19.
- **Date**: 2026-12-03
- **Why**: Genesis components and the Fluent base are React. Code that stays inside the common React API also runs on Preact compat later.
- **Rejected**: Preact 10. Genesis would need an adapter layer for every component.
- **Evidence**: [React 19 release](https://react.dev/blog/2024/12/05/react-19); Genesis `core` peer dependencies.

## Scenarios follow what the owner does, not the page's layers

- **Decision**: Scenarios are open and see what to do now, act on the top item, and know when the queue is loading, failed, or old.
- **Date**: 2026-12-03
- **Why**: Header, rows, and footer are parts of one view. Splitting them by layer scattered one goal across scenarios.
- **Rejected**: A host-contract scenario. The host interface is the page input and a data entity, so it needs no scenario.
- **Evidence**: `feature-context` spec, `FR:spec.scenarios.coverage`.

## Follow-ups left out of the first slice

- **Decision**: These wait for a later slice: `j` and `k` keys, a `⋯` menu with Open on GitHub and Copy link, a next-in-queue line, a stale mark on the refresh button, project filter pills, the reason, minutes, and project beside the primary button, and a read count on the loading line.
- **Date**: 2026-12-03
- **Why**: The page answers "what must I do now, in order" and opens the top PR in one click. The detail pane would repeat the reason and minutes a row already shows, and pills and counts do not serve that goal.
- **Rejected**: Keeping them as P2 or P3 FRs. They still need tests and review, so no P3 rows remain.
- **Evidence**: [PR 353](https://github.com/Xerilium/catalyst/pull/353) review items 8, 9, and 10.
