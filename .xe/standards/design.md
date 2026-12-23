# Design standard

Build the UI from shared components. Never hand-build one of them.

## Canonical components

| Need | Component | Never |
| --- | --- | --- |
| Group or sub-group of rows | `GroupSection` (`packages/ui/src/rows.tsx`) | A header with `rx-gt`, `rx-gh` or `data-group-id` in another file |
| Colored state block | `Callout` (`packages/ui/src/callout.tsx`) | A `div` with `rx-capn`, `rx-sb` or a color of its own |
| Dialog, confirm, setup, flyout over the pane | Fluent `Dialog` or a surface marked `aria-modal` or `data-rx-modal` (the cover signal of `useModalCover` reads them) | A fixed `div` that overlays the window with no such mark |
| Decision with options | Decision panel and interview | A bespoke prompt |

## Tone

- Four tones: `info`, `warn`, `critical`, `success`.
- One color for each tone, in every use.
- `critical` is an alert. The rest are status.
- Map a legacy `error` to `critical` with `calloutTone`.

## Sub-groups

- Rows are all in sub-groups or all flat.
- Show sub-group headers only when two or more are not empty.
- Build them in `subgroups()` (`packages/ui/src/board.ts`) alone.

## Guards

- `packages/ui/tests/groupShared.test.tsx` fails on a hand-built group header.
- `packages/ui/tests/subgroups.test.tsx` fails on a mixed group.
