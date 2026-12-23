# Design Decisions: Reactor Focus

## Focus takes over the list area and keeps the pane

- **Decision**: Focus replaces the list, and the browser pane stays beside it on the PR of the current card.
- **Date**: 2026-12-23
- **Why**: The Needs decision group holds many buttons per row. One card with one primary action cuts the choices, and the pane keeps the PR in view.
- **Rejected**:
  - A modal. It hides the pane.
  - A new window. It breaks the keys and the filters of the board.

## The queue holds only what waits on the owner

- **Decision**: A PR joins the queue only in a group where the next move is the owner's.
- **Date**: 2026-12-23
- **Why**: Work that Reactor drives gives the owner nothing to do, and showing it would hide the real next action.
- **Rejected**: One queue for every PR with a mark for who owes the move.

## Tier, then unblock value, then effort, with aging

- **Decision**: Release labels and milestones set the tier. Unblock value and minutes break ties. A card gains a tier every 3 days, and no repo runs more than 2 in a row.
- **Date**: 2026-12-23
- **Why**: Quick wins first alone starves hard work and quiet repos. A plain score lets the owner read why a card is next.
- **Rejected**:
  - Pure effort order. It leaves blockers for last.
  - A learned model. The owner could not check it.

## Undo holds the action for 8 seconds

- **Decision**: Focus sends an action after an 8-second hold, with `Undo`, and asks for no confirm dialog.
- **Date**: 2026-12-23
- **Why**: A confirm on each card kills the pace. A hold makes every action reversible, including those that GitHub cannot undo once sent.
- **Rejected**: A confirm dialog on Approve, as the board has.
