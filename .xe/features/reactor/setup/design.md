# Design: Reactor Setup

The visual and interaction design of the setup flow. The rules of `.xe/standards/design.md` apply. The words follow `.xe/standards/content.md`. Mockup: `mockup.html` in this folder.

## Direction

Setup is a short, calm moment, not a form. The model is the macOS Setup Assistant: one question per screen, one button that moves you on, and nothing else in view.

- **One hero action per step.** It is always in the same place: the bottom right. Its label names the next thing to do (`Install Node`), so you never look for it.
- **The list is the status.** Each row is a name, one line, and a state. Only the row that is next opens to show its command or terminal.
- **Color means progress or "do this".** Brand color shows only on the hero button and on the step marks. The green check is the one status color. All else is neutral text on neutral surfaces.
- **No boxes.** Rows have no border, no divider, and no card. Space separates them. The next row sits on one soft inset fill.
- **Fixed frame.** The sheet keeps one size across the three steps. Only the content changes, so nothing jumps.

## Surfaces

One component, `SetupFlow`, draws the steps. Two hosts show it. The content and the layout are the same in both.

| Host | When | Build |
| --- | --- | --- |
| **Window** | A required tool (`git`, `node`, `gh`) is missing (`FR:wizard.gate`) | Full window on `--gen-color-surface-1`. No board. The title bar keeps the traffic lights and a drag region of `--rx-hh`. The column is centered. It carries `aria-modal="true"` and `data-rx-modal`. |
| **Sheet** | All other times, and from Settings | Fluent `Dialog` (`modalType="modal"`) with `DialogSurface`, over the board and `--rx-scrim` |

When the gate lifts, the window host fades out (`--gen-duration-normal`) and the board fades in behind the sheet on the next step. You see the app come alive. Focus moves to the heading of the next step.

### Sheet frame

- Width 640px. Height 600px, fixed. The body scrolls inside when a terminal makes it tall. The header and the footer do not scroll.
- Fill `--gen-color-surface-raised`. Radius `--gen-radius-l`. Shadow `--gen-elevation-shadow28`. One 1px hairline in `--gen-color-surface-stroke` (the Mac raised surface).
- Padding `--gen-space-xxl` (32px) on all sides.

### Window frame

- Column 560px wide, centered. The top of the column is at 15% of the window height, min 64px.
- The Reactor app icon, 48px, sits above the step marks. This is the only place the icon shows. It anchors the empty window and says whose setup this is.
- No sheet fill, no shadow, no radius: the window is the surface.

## Layout of a step

From top to bottom. Values are Genesis space tokens on the 4px grid.

1. **Header bar** (height 24px): `StepProgress` on the left. `Close` on the right.
2. 32px (`--gen-space-xxl`).
3. **Heading**: the H1 of the step.
4. 4px (`--gen-space-xs`).
5. **Lead**: one sentence.
6. 24px (`--gen-space-xl`).
7. **Notice** (only offline): one `Callout`, then 16px.
8. **List**: the rows of the step, 4px apart.
9. Flexible space, so the footer sits at the bottom of the frame.
10. **Footer** (height 32px): `Back` on the left. `Skip for now` and the hero action on the right, 8px apart.

There is no visible title `Set up Reactor`. It is the accessible name of the dialog and the window title. A second title over the step heading is a duplicate (`No dead space, no duplicates`).

## Components

| Element | Build | Note |
| --- | --- | --- |
| Sheet | Fluent `Dialog`, `DialogSurface`, `DialogBody`, `DialogContent`, `DialogActions` | `DialogTitle` is not drawn; set `aria-label` on the surface |
| Close | `Button appearance="subtle"` with `Dismiss16Regular`, `aria-label` and title `Close` | Icon-only, 24px target |
| Step marks | **New** `StepProgress` | See below |
| Heading | `h1` with `tabIndex={-1}` | Takes focus on each step change |
| Row | **New** `ChecklistRow` | See below |
| Row mark | `StepIcon` (`CloudSetup.tsx`) for todo, now, done; `StatusIcon tone="critical"` for a failed row | Replace the `DismissCircle24Filled` fail mark of `StepIcon` with `StatusIcon` (design standard: critical is the circle with "!") |
| Command | `.rx-code` block with an icon-only `Copy16Regular` button (`rx-tbb`) | No text button `Copy command`; the icon has the label |
| Terminal | `TermView` (`CloudSetup.tsx`) | The one terminal of the sweep driver (Architecture Constraints) |
| Row text button | `Button appearance="transparent" size="small"` in `--rx-link` | `Set up`, `Edit`, `Details` |
| More options | **New** `Disclosure` | See below |
| Offline notice | `Callout tone="info"` with `CalloutAction` `Check again` | One notice. No warning color: the cause is not a fault of Reactor or of you |
| Loading rows | `Skeleton` and `SkeletonItem` | Only after 300ms, so a fast check does not flash |
| Hero action | `Button appearance="primary"` | One in view, always |
| Back, Skip for now, Cancel | `Button appearance="subtle"`; `Cancel` uses `appearance="secondary"` in the hero slot | |
| Busy mark | `StepIcon state="now"` (the arc) | The one busy indicator. No `ProgressBar` |

### New shared components

Each one replaces a pattern that is built by hand today in two or more places. Add each to the table of canonical components in `.xe/standards/design.md` when it lands.

- **`StepProgress`** (`packages/ui/src/stepProgress.tsx`). Props: `steps: string[]`, `current: number`. Draws one label over one 2px bar per step. Done: bar `--gen-color-primary-on-surface`, label `--gen-color-text-secondary`. Current: same bar, label `--gen-color-text-primary` at semibold. To do: bar `--gen-color-surface-stroke`, label secondary. Each bar is 40px wide, radius 1px, 8px apart. It is an `ol` with `aria-label` `Setup steps`, `aria-current="step"` on the current item, and a hidden prefix `Step 1 of 3:`. **Why new:** Setup (`rx-wiz-dots`) and Cloud setup (`CloudSetup.tsx`) each draw their own step marks.
- **`ChecklistRow`** (`packages/ui/src/checklistRow.tsx`). Props: `mark`, `name`, `line`, `state` (text), `trailing` (one control), `active`, `children` (the open body). Grid: 20px mark, 12px gap, text, trailing at the right edge. **Why new:** the setup steps, the Setup check card of Settings, and the steps of Cloud setup are three builds of one row (`.rx-steps li`, `.rx-srow`). The design standard asks for one list row build.
- **`Disclosure`** (`packages/ui/src/disclosure.tsx`). A button row with `ChevronRight16Regular` that turns 90 degrees, `aria-expanded`, and `aria-controls` on the region it opens. **Why new:** the design standard names disclosure as one-build, and no canonical build exists. Setup `Details`, Chat, and Settings each hand-build one today.

## Type scale

The Genesis family. No other size in this flow.

| Use | Token | Size and line |
| --- | --- | --- |
| Heading, sheet | `--gen-type-title3-*` | 20 / 28, semibold |
| Heading, window | `--gen-type-title2-*` | 28 / 36, semibold |
| Lead | `--gen-type-body1-*` | 14 / 20, `--gen-color-text-secondary` |
| Row name | `--gen-type-body1-strong-*` | 14 / 20, `--gen-color-text-primary` |
| Row line, row state, step labels, helper | `--gen-type-caption1-*` | 12 / 16, `--gen-color-text-secondary` |
| Command, terminal | `--gen-type-code-*` | 12 / 16, `--gen-color-text-primary` |
| Buttons | Fluent default (body1) | 14 / 20 |

Two loud things per screen: the heading and the hero button. Never set opacity on text.

## Color

| Role | Token |
| --- | --- |
| Window fill | `--gen-color-surface-1` |
| Sheet fill | `--gen-color-surface-raised` |
| Active row fill, command fill | `--gen-color-surface-2` |
| Terminal fill | `--gen-color-surface-1` (an inset well inside the active row) |
| Hairline, step bar to do | `--gen-color-surface-stroke` |
| Text | `--gen-color-text-primary`, `--gen-color-text-secondary` |
| Hero button | `--gen-color-primary`, text `--gen-color-text-on-brand` |
| Step bar done and current | `--gen-color-primary-on-surface` |
| Row text buttons | `--rx-link` |
| Ready check | `--gen-color-status-success-fg` (the icon only, never the text) |
| Failed mark | `StatusIcon` critical. The line stays secondary text |

- Brand color shows in two places: the hero button and the step bars. Nowhere else.
- A row state is text, never a colored pill or badge.
- Text reads at 4.5 to 1 or more on its fill, in dark and light. The step bar reads at 3 to 1 against the fill.

## Rows

Anatomy, left to right: mark (20px), then name over line, then the state at the right edge. Padding 12px block, 16px inline, so marks align whether or not a row is active. Min height 56px.

- **Not active:** no fill.
- **Active** (the row the hero action acts on): fill `--gen-color-surface-2`, radius `--gen-radius-m`. Its body opens under the line, 8px down: the command or the terminal.
- **One active row at most.** Every other row stays closed. A missing tool that is not next shows only its name, line, and `Needs install`.

### State text at the right edge

| State | Mark | Text |
| --- | --- | --- |
| `ready` | Green check | `Ready` |
| `missing` | Empty ring | `Needs install` |
| `needs-signin` | Empty ring | `Needs sign-in` |
| `checking` | Arc | `Checking` |
| Session runs | Arc | `Installing` or `Signing in` |
| `skipped` | Empty ring | `Set up` (row text button), with `Skipped` as the line prefix |
| `blocked` | Empty ring | `Cannot do now` |
| Failed | `StatusIcon` critical | `Details` (row text button) |

## Step 1: Install

Rows in this order: Git, Node, GitHub CLI, Claude Code (`FR:walk.dialog.order`).

- The first missing tool is the active row. Its body shows the command in a `.rx-code` block: the command on the left, the source (`Homebrew`) in caption text, and the copy icon on the right. You see what runs before you click (`FR:install.confirm`).
- The hero action reads `Install {name}`. One click runs one install (`FR:install.confirm.one`).
- While it runs, the command block becomes the terminal (`TermView`, 9 lines, 144px), with one helper line under it. The hero slot shows `Cancel`. `Skip for now` hides.
- When the tool answers, the check draws in, the row closes, and the next missing tool becomes active. Nothing installs by itself (`NFR:safe`).
- When every tool is ready, the lead reads `All four tools are ready.` and the hero reads `Continue`.

### Step 1 exceptions

| Case | Line of the active row | Hero |
| --- | --- | --- |
| Homebrew is missing (macOS) | `Homebrew is not on this computer. Install it from its page, then come back.` | `Open Homebrew page` (`Open16Regular`) |
| winget is missing (Windows) | `winget comes with App Installer from Microsoft. Get {name} from its page.` | `Open {name} page` |
| Installed, not found | `Installed. Reactor needs to restart to see it.` | `Restart Reactor` |
| Xcode tools installer opened | `Finish the installer window. Reactor continues by itself.` | `Cancel` |
| Install failed | `The install did not finish.` with `Details` | `Try again` |
| Held by another item | `Finish {name} first.` | The action of the item it waits on |
| Terminal cannot load | `A terminal window opened. Finish there.` | `Cancel` |

`Details` opens a `Disclosure` with the command and the last line of the cause, in code text.

## Step 2: Sign in

Rows: GitHub, then Claude Code. Same anatomy and the same rules as step 1.

- The hero action reads `Sign in to GitHub`, then `Sign in to Claude`, then `Continue`.
- While a sign-in runs, the active row shows the terminal and one helper line. The check draws in when the status command sees the sign-in. The terminal closes by itself (`FR:signin.detect`).
- A `GITHUB_TOKEN` shows as ready, with the line `Signed in with GITHUB_TOKEN.`
- An expired sign-in shows the line `Your sign-in expired. Sign in again.`

## Step 3: Repos

At most three rows. No row has `Skip`: you skip an option by leaving it alone.

1. **Collections**: always.
2. **Catalyst**: only while some repos lack Catalyst. The line gives a count, never names.
3. **More options**: one `Disclosure` row, closed by default. Open, it shows Autopilot and Commands (only while repos lack Catalyst) and Claude cloud, indented 32px, with the same row anatomy.

- Each row has one trailing text button `Set up`. It opens the matching section of Settings and keeps the choice `chosen`. After it, the row shows the green check and `Edit`.
- No row is active on this step. There is no fill.
- The hero reads `Done`. It closes the flow with no choice needed (`FR:wizard.repos.done`).

## Footer and navigation

| Step | Left | Right |
| --- | --- | --- |
| 1 | none | `Skip for now` (only while an optional tool is left), hero |
| 2 | `Back` | `Skip for now`, hero |
| 3 | `Back` | `Done` |
| Window host (gate) | none | hero only. No `Skip`, no `Back`, no `Close` (`FR:wizard.gate.noskip`) |

- **Skip for now** marks every item left in the step `Skipped` and moves on. The cost of a skip is already on screen, in the line of each optional row (see Copy), so the button needs no warning line.
- **Check again** is not in the footer. Reactor checks again by itself: when the window gets focus, every 2 seconds while a terminal is open, and when the network returns. `Check again` shows only where a manual check helps: the offline notice, and the `Run this in your own terminal` state.
- **Close** is always in the header of the sheet.

## States of the flow

| State | Look |
| --- | --- |
| **Loading** (first check) | Heading and lead show. Rows show as `Skeleton` after 300ms. No hero until the check answers. Live region: `Checking`. |
| **Complete step** | Passed with no click on open (`FR:wizard.start`). |
| **Nothing to do** | The flow does not open (`FR:first.open.none`). |
| **Offline** | `Callout tone="info"` over the list: `Reactor cannot reach the internet. Installs and sign-ins need it.` with `Check again`. Rows that need the network show `Cannot do now`. The hero hides; `Skip for now` stays. When the network returns, the notice leaves and the rows refresh. |
| **Error** | The row shows the critical mark and one plain line. Raw text shows only in `Details` (`FR:walk.copy`). |
| **Success** | Step 3 lead reads `Reactor is ready. The rest is optional.` once steps 1 and 2 are complete. There is no confetti and no extra screen. |

## Motion

All motion uses Genesis durations and `--gen-ease-deliberate`. Under `prefers-reduced-motion: reduce`, every transition below is off and the state changes at once. The arc becomes a still ring with the state text, which already names the state.

| Change | Motion | Time |
| --- | --- | --- |
| Step change | Old content fades out and moves 8px; new content fades in from 8px on the other side. Forward moves left, Back moves right. The frame does not move. | `--gen-duration-normal` (200ms) |
| Step bar fills | Width 0 to full | `--gen-duration-normal` |
| Check draws in | Fade and scale from 0.8 to 1 | `--gen-duration-quick` (120ms) |
| Row opens or closes | Height and fade | 200ms |
| Disclosure | Chevron turns 90 degrees; region height and fade | 120ms / 200ms |
| Sheet in and out | Fluent `Dialog` default | Fluent default |
| Gate lifts | Window host fades out; board and sheet fade in | 220ms |

Nothing loops except the arc of a live session.

## Keyboard and accessibility

WCAG 2.2 AA. The WAI-ARIA dialog pattern for the sheet and the disclosure pattern for `More options` and `Details`.

- **Return** runs the hero action (the Mac default button), unless focus is in the terminal or on another button.
- **Esc** closes the sheet. It does nothing in the window host. Inside the terminal, Esc goes to the terminal.
- **Tab order:** Close, row controls top to bottom, Back, Skip for now, hero.
- **Focus:** on open and on each step change, focus moves to the heading (`tabIndex={-1}`), so a screen reader reads the step. The focus trap of the dialog does not take the keys of the terminal (`useUncontrolledFocus`). The keys that leave the terminal are the ones `TermView` sets today.
- **Names:** the dialog is `Set up Reactor`, with the lead as its description. Every icon-only button has an `aria-label` and a title with the same verb.
- **State:** each state is text next to its mark (`FR:walk.a11y`). One polite live region says each change once: `Node: Ready`.
- **Targets:** every control is 24px by 24px or more. The Genesis focus ring shows on every control.
- **Contrast:** text 4.5 to 1; step bars, marks, and the focus ring 3 to 1.

## Width

| Window | Sheet | Window host |
| --- | --- | --- |
| 600px | Width is the window less 16px on each side. Padding 24px (`--gen-space-xl`). Heading stays title3. The footer stays on one line. | Column fills the window less 24px on each side. Heading title3. |
| 900px | 640px, centered | 560px column, heading title2 |
| 1200px and more | 640px, centered. It never grows: a wide line is harder to read. | 560px column, heading title2 |

Below 520px of height, the sheet takes the full height less 16px, and only the list scrolls.

## Copy

Simplified Technical English. Hand these to the content strategist to record. Existing keys are in `packages/ui/src/strings.ts`.

### Steps

| Key | Text |
| --- | --- |
| Step labels | `Install`, `Sign in`, `Repos` |
| Step 1 heading | `Install the tools` |
| Step 1 lead | `Reactor installs each tool from its official source. You approve each install.` |
| Step 1 lead, all ready | `All four tools are ready.` |
| Step 2 heading | `Sign in` |
| Step 2 lead | `Each sign-in opens in the tool. Reactor never sees your password or code.` |
| Step 2 lead, all ready | `You are signed in.` |
| Step 3 heading | `Set up your repos` |
| Step 3 lead | `These are optional. You can change them in Settings.` |
| Step 3 lead, all ready | `Reactor is ready. The rest is optional.` |

### Rows: name and line

The line says what the tool is for. On an optional item it also says the cost of a skip, so the skip has its consequence before the click (`FR:skip.consequence`, `FR:walk.why`).

| Name | Line |
| --- | --- |
| `Git` | `Needed to install Catalyst.` |
| `Node` | `Needed to install Catalyst.` |
| `GitHub CLI` | `Needed for the board.` |
| `Claude Code` | `Needed for AI actions. The board works without it.` |
| `GitHub` | `Needed for the board.` |
| `Claude Code` (sign-in) | `Needed for AI actions and Auto-sweep. The board works without it.` |
| `Collections` | `Group repos on the board.` |
| `Catalyst` | `{n} repos lack Catalyst. Each install opens a PR.` |
| `Autopilot` | `Let Autopilot work PRs in repos without Catalyst.` |
| `Commands` | `Set the commands for repos without Catalyst.` |
| `Claude cloud` | `Run AI work in the cloud.` |
| Ready line | The version the tool answers, such as `2.47.1` |
| Skipped line | `Skipped. ` and then the line of the row |

### Actions and helpers

| Use | Text |
| --- | --- |
| Hero, install | `Install {name}` |
| Hero, sign-in | `Sign in to GitHub`, `Sign in to Claude` |
| Hero, next step | `Continue` |
| Hero, last step | `Done` |
| Secondary | `Back`, `Skip for now`, `Cancel`, `Try again`, `Restart Reactor`, `Check again` |
| Row text buttons | `Set up`, `Edit`, `Details` |
| Disclosure | `More options` |
| Copy icon | `Copy command` (label and title); `Copied` (title for 2 seconds) |
| Command source | `Homebrew`, `Xcode`, `winget`, `npm` |
| Helper, install | `Type your Mac password here if asked. Reactor never sees it.` |
| Helper, install (Windows) | `Approve the Windows prompt if it shows. Reactor never sees it.` |
| Helper, GitHub | `Copy the one-time code, then finish in your browser.` |
| Helper, Claude | `Finish in your browser. Reactor continues by itself.` |
| Run it yourself | `Run this in your own terminal, then check again.` |
| Offline | `Reactor cannot reach the internet. Installs and sign-ins need it.` |

## Rejected

- **Five option rows on step 3, each with a line, `Choose`, and `Skip`.** Fifteen controls for optional work. Now: at most three rows and one text button each.
- **The repo names in the Catalyst line.** A long list wraps and pushes the hero down. A count says the same thing.
- **The command of every missing tool at once.** Four code blocks look like a terminal guide. Only the next tool shows its command, before its click.
- **The hero button on each row.** The eye hunts for it. One fixed place is faster (Fitts) and matches the Mac assistants.
- **A `ProgressBar` and an arc at once.** Two indicators of one thing. The arc in the row is the one indicator.
- **A visible `Step 1 of 3` line and labeled dots.** Two indicators of one thing. The labels and bars stay; the count is in the accessible name.
- **`Check again` in the footer.** Reactor checks by itself. A manual button shows only where the automatic check cannot help.
- **A warning line under the list that lists each skip cost.** It repeats the row lines.
- **A welcome screen.** It adds a step with no action.
- **A full window every time.** Behind the sheet, the board shows what setup unlocks. The full window is only for the gate, where there is no board to show.
