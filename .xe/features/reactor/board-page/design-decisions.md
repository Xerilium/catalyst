# Design Decisions: Reactor Board Page

## The board page replaces the owner's PR board

- **Decision**: The page matches the board it replaces: groups in attention order, one-line rows, details on click, one action select per row, filters, and saved page state.
- **Date**: 2026-12-06
- **Why**: The owner runs their day from that board. A simpler list would not replace it.
- **Rejected**: A flat ranked list with one primary button. It had no groups, filters, actions, or saved state.
- **Evidence**: Owner's PR board requirements; [PR 353](https://github.com/Xerilium/catalyst/pull/353) review.

## One feature per page

- **Decision**: Each page is its own feature with one responsibility. The board is the first. The package that holds the page code is shared by hosts.
- **Date**: 2026-12-06
- **Why**: The app hosts pages. A single `ui` feature held every page and the host contract.
- **Rejected**: One `ui` feature. It had no single responsibility.
- **Evidence**: [PR 353](https://github.com/Xerilium/catalyst/pull/353) review.

## Actions are saved, not performed by the page

- **Decision**: The page saves Approve, Autopilot, and the rest as actions. The page never merges, approves, or closes a PR itself.
- **Date**: 2026-12-06
- **Why**: Approve, Autopilot, and sweep run through the quality gates of the repo's own tools.
- **Rejected**: A one-click label write from the page. It skips the gates and needs write access.
- **Evidence**: Owner's PR board requirements.

## Group titles carry counts only

- **Decision**: Groups show a title and a count and no description.
- **Date**: 2026-12-06
- **Why**: The owner knows the groups, and a description adds a line to every group.
- **Rejected**: Group descriptions.
- **Evidence**: Owner's PR board requirements.

## React, not Preact

- **Decision**: The page is written in React 19.
- **Date**: 2026-12-03
- **Why**: Genesis components and the Fluent base are React. Code that stays inside the common React API also runs on Preact compat later.
- **Rejected**: Preact 10. Genesis would need an adapter layer for every component.
- **Evidence**: [React 19 release](https://react.dev/blog/2024/12/05/react-19); Genesis `core` peer dependencies.

## The page builds on Genesis and Fluent UI

- **Decision**: The page uses the Genesis `--gen-` values, `ThemeRegion` with the `genesis-light` and `genesis-dark` themes, and Fluent UI controls. It composes its own list row because Genesis ships none.
- **Date**: 2026-12-07
- **Why**: Genesis owns the look of every app. Own tokens and fonts drift from it, and Fluent UI is its control base.
- **Rejected**: Own tokens, Inter fonts, and plain stand-ins for every control. They looked different from Genesis and doubled the work to keep both.
- **Evidence**: Genesis `packages/ui` README and `design-runtime` spec.
