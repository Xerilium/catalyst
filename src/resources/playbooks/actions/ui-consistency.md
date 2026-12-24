# UI Consistency

Keep new UI on the project's shared components and tokens. Builders run this before and after they write UI. Reviewers run it as a gate.

‼️ Write for **Plain Language**: like a human explaining it to a teammate

## Inputs

- `mode`: `build` (before and after writing UI) or `review` (checking a change someone else wrote)
- `scope`: The files, screens, or diff in scope

## Instructions

Skip when the change touches no UI: no markup, styles, components, icons, or copy shown on screen.

### 1. Read the inventory

1. Read `.xe/standards/design.md`, the **Canonical components** table, and the design tokens
2. List shared components in the UI package or folder when the table is missing or stale. Look for popover, menu, toast, tooltip, info balloon, segmented control, disclosure, count chip, badge, empty state, banner, dialog, list row, and icon.
3. Note each pattern the change needs, and the component that already covers it

### 2. Build (`mode: build`)

1. Reuse the shared component for each pattern. Extend it when it lacks a prop. Never copy it.
2. Add a new component only when none fits. Add it to the canonical table in the same change, with its owner file and a "never" column entry.
3. Take every color, radius, space, size, and motion value from a token. A missing value becomes a new token, not a local value.
4. Draw icons with the project's icon set. Never use a text glyph or emoji as an icon.
5. Give each icon-only button an accessible name and a tooltip. Use the shared tooltip.
6. Put a long description in the shared info balloon. Never put it inline.
7. Never reuse another component's class to borrow its layout. Share the component, or write a new class.
8. Run `npx catalyst check --rules "ui.*"` and fix every finding. Fix the cause. Do not add `ui-allow` unless a written reason belongs in the design standard.
9. Render the result at the design standard's sizes and themes, and look at it next to the screens it neighbors

### 3. Review (`mode: review`)

Check each item against the diff and the rendered result. Report each miss with the file and line (or screen), the shared component to use, and the fix.

- **Duplicate:** a second build of a pattern the canonical table already covers (popover, menu, toast, segmented control, chevron or disclosure, count chip, empty state, banner, KPI, list row)
- **Inline help:** a description in the layout where the shared info balloon belongs
- **Hard-coded value:** a color, radius, or spacing outside the tokens. Include slider, track, and background colors that differ from the shared control.
- **Glyph icon:** a text character or emoji used as an icon, such as a bare triangle for a warning
- **Unlabeled icon button:** no accessible name, or no tooltip
- **Borrowed class:** a class from another component used for layout, so the new element stretches or inherits its rules
- **Neighbor mismatch:** sizes, states, or motion that differ from the same pattern elsewhere on screen
- **Unrecorded variant:** a new component or variant with no canonical table entry and no written reason

Classify a duplicate, a hard-coded value, a glyph icon, and an unlabeled icon button as **Should fix** at least. Classify as **Blocker** when the project's design standard says the pattern has one build, or when `catalyst check` reports an `error`.

### 4. Keep the guard current

1. After a drift fix, add the pattern to the canonical table in `.xe/standards/design.md`
2. Add a `check.canonical` entry in `.xe/config/catalyst.json` that maps the ad-hoc pattern to the shared component, with the component's own file in `allow`
3. Add a project test when the pattern is not a text pattern (for example, a rendered tooltip or a computed style)

## Exit Criteria

- [ ] Inventory read; each needed pattern mapped to a shared component or a recorded new one
- [ ] `npx catalyst check --rules "ui.*"` clean, or each finding fixed or justified in the design standard
- [ ] Rendered result checked (build) or findings reported with a verdict (review)
- [ ] Canonical table and `check.canonical` updated for any new component or fixed drift
