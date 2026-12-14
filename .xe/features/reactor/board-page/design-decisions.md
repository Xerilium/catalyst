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

## The board palette maps to Genesis roles

- **Decision**: The page takes each board color role (page, surface, line, accent, chip, ask, recommend, warning) from a Genesis value. It keeps the Genesis font family and sets the type scale to 14, 12, and 11px from Genesis type values.
- **Date**: 2026-12-13
- **Why**: Parity means the same roles and the same sizes, not the same hex codes. This keeps `FR:look.values.none` and the Genesis decision above.
- **Rejected**: Bundling Inter and Space Grotesk, and copying the board hex values. Both fork the Genesis look.
- **Evidence**: Gap list 1.6 and 1.7 allow mapping to Genesis. Roles map to Genesis status values: ask and warning to `status-warning`, recommend to `status-success`, critical to `status-error`, info to `status-info`.

## A click loads the pane, and the toolbar lives in the board window

- **Decision**: A PR number click calls `host.open` with `pane`. `Cmd`-click, `Ctrl`-click, middle-click, and `o` call it with `external`. The pane toolbar is board HTML driven by `host.pane`.
- **Date**: 2026-12-13
- **Why**: A native pane view sits outside the page tab order. A toolbar in the page keeps tab order and focus rules.
- **Rejected**: A toolbar inside the pane view; a new window per PR.
- **Evidence**: Creative director direction for the pane; the hard requirement for an attached in-app browser.

## Row keys match the board's group numbers

- **Decision**: `g` then 1 to 6 jumps to the board's group numbers 1 to 6 (the Needs me groups). `Esc` clears search first, then closes a menu.
- **Date**: 2026-12-13
- **Why**: The owner already knows these numbers, and Needs me hides every other group.
- **Rejected**: Numbering by screen position, which shifts as groups empty.
- **Evidence**: Board group order; creative director keyboard spec.

## An action and a comment can share one PR

- **Decision**: Picking an action keeps the comment, and saving a comment keeps the action.
- **Date**: 2026-12-13
- **Why**: The board does this, and a comment is an instruction that often goes with an action.
- **Rejected**: The earlier rule that one choice deletes the other. It lost owner text.
- **Evidence**: Gap list 6.10.

## Waiting on others holds only approved focus-milestone PRs

- **Decision**: Another person's PR that the owner approved shows in Waiting on others only when it sits in a focus milestone. Every other approved PR stays hidden.
- **Date**: 2026-12-13
- **Why**: The board keeps the FinOps toolkit release scope visible and nothing else.
- **Rejected**: Showing every approved PR. It adds rows the owner cannot act on.
- **Evidence**: Gap list 4.2.

## Not ported from the board, or kept as Reactor extras

- **Decision**: The board's session toast, its unused WIP age field, and its unrendered comment button are dead code and are not ported. Refresh and Run stay as header buttons. The ETA stays in Pending AI action. The ask tag comes from the report `tag` first; the tags file is a fallback. The types CI, build, style, and revert, which the board data lacks, take ⚙️, 📦, 🎨, and ⏪.
- **Date**: 2026-12-13
- **Why**: Reactor pulls data on demand, so the owner needs Refresh and Run. One tag source is simpler than two.
- **Rejected**: Porting dead code.
- **Evidence**: Gap list 1.3, 5.13, 5.14, 9.5, 5.6.

## Execution engine is its own feature

- **Decision**: The sweep cycle, workers, coverage check, executor for Refresh, Assist, and comments, live server start, and Needs me badge are not part of this page. They move to a later feature.
- **Date**: 2026-12-13
- **Why**: The page shows and saves marks. Running them is a separate job with its own risks.
- **Rejected**: Folding the engine into the page spec.
- **Evidence**: Gap list section 13; creative director build order, phase 4.
