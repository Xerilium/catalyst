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

## Principles from the screens review

- **One component per pattern.** Banner, toast, popover, menu, disclosure, segmented control, count, empty state, KPI, and list row each have one build. A second variant needs a written reason here.
- **Calm by default.** Color means "act now". Normal, busy, idle, and full use stay neutral. Red and yellow show only when the owner can fix something. Nothing loops unless work is live.
- **Two loud things per screen.** One H1, and at most one primary action in view. Everything else is 12 to 14px, in primary or secondary text.
- **Tokens only.** No hex, rgb, raw radius, or off-grid spacing (4, 8, 12, 16, 24, 32). A missing value becomes a Genesis token, never a local value. A scrim is `--rx-scrim` (the Genesis shadow color at 32% in light, 50% in dark), never the text color.
- **Native Mac first.** Rounded inset selection, raised popovers with hairlines, the Genesis font family, and `cursor: default` on controls. The command bar keeps square, full-height commands.
- **One focus ring, 24px targets.** Every control has a hit area of 24px by 24px at least. Brand text uses `--rx-link` (brand 60 in light, brand 70 in dark). Never set opacity on text.
- **Motion in and out.** 120ms for state changes, 180 to 220ms for layout, an exit for every entrance, and none under reduced motion.
- **No dead space, no duplicates.** No repeated title, value, or progress indicator. An empty section takes 0px.
- **Render before you approve.** Every design change gets screenshots at 1280 and 900, in dark and light.

## What AI must reuse

`packages/ui/tests/consistency.test.ts` fails the build on each rule below. Each failure names the shared component to use.

- **Status mark:** `StatusIcon` (`statusIcon.tsx`). Warning is the triangle with "!" in the warning token. Critical is the circle with "!" in the critical token. Never type ▲ or ⚠, and never draw a triangle.
- **Step marks:** `StepProgress` (`stepProgress.tsx`): one label over one bar per step; the count is for screen readers only.
- **Checklist row:** `ChecklistRow` (`checklistRow.tsx`): mark, name over one line, state, one trailing control, and an open body for the active row.
- **Disclosure:** `Disclosure` (`disclosure.tsx`): a button row with a turning chevron, `aria-expanded`, and `aria-controls`.
- **Slider:** `RxSlider` (`RxSlider.tsx`). One track, fill, thumb, and disabled look.
- **Description of a field or row:** `InfoLabel` on the label. Never an inline gray line.
- **Close on an outside press:** `Pop` or `useLightDismiss` (`pop.tsx`). Never your own `document` listener.
- **Menu, popover, tooltip:** the Genesis components. Never your own `role=menu`, `role=tooltip`, or `role=listbox`.
- **Icon-only button:** `rx-tbb` with an `aria-label` and a title.
- **Color:** `--gen-color-*` tokens. No hex.
- A rule has a ceiling per file for old violations. The ceiling only goes down.
