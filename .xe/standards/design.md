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

## Callout action

- A `Callout` draws its action with `CalloutAction`. The action takes the tone of the callout. The colors live in `packages/ui/src/callout.css` alone.
- Text on an action reads at 4.5 to 1 or more, in the dark and the light theme. The focus ring stays visible.
- An action never points where the owner already is. It hides there. Else it switches to the target and lights it for 2 seconds (`requestHighlight`).
- `packages/ui/tests/calloutCta.test.tsx` holds this.

## Notices

- A notice is a warning or an error only when the owner must act. All else is `info` (neutral icon) or `success`.
- Put no emoji in the text of a notice. The icon carries the tone.
- A notice has an action, or it is purely informative and leaves when its cause clears or after a time. A second action is quiet.
- One notice for each kind of event. It updates in place with a count. It never repeats for each item.
- `apps/reactor/src/host/driver/notice-text.ts` (`noticeRuleProblem`) holds these rules. The driver checks every notice with it under test.
- The words follow `.xe/standards/content.md`.
