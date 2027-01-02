# Design: Reactor Setup

The visual and interaction design of setup (`FR:wizard`). The rules of `.xe/standards/design.md` apply. The words follow `.xe/standards/content.md`. Mockup: `mockup.html` in this folder (dark and light).

## Direction

Setup asks one thing at a time, then gets out of the way. Each screen is one unmet need: a mark, a name, one line, and one button. When the need is met, the next screen comes by itself. Reactor chooses every safe default and asks nothing it can find for itself.

- **One screen, one need.** No list of tools, no steps, no cards, no chips, no log (`FR:wizard.quiet`).
- **One button that moves you on.** It is always at the bottom right, and its label names the tool (`Install Node`).
- **The mark is the state.** One ring around the Reactor mark shows checking, working, ready, or a problem. No progress bar, no spinner of its own.
- **One thin line is the progress.** It runs across the top edge of the sheet and fills as needs are met.
- **Color only where it means something.** Brand on the button, the progress line, and the working arc. Green on the ready badge. Red on the error badge. All else is neutral.
- **Never.** Reactor never asks for a password, token, or code. It never changes the permission mode of another session.

## What has no screen

| Need | Default, with no question | Rule |
| --- | --- | --- |
| A `gh` sign-in or a `GITHUB_TOKEN` that Reactor finds | Counts as ready | `FR:wizard.defaults.signin` |
| Repos | Every repo the GitHub sign-in can read | `FR:wizard.defaults.repos` |
| Catalyst install, Autopilot, commands, cloud environment | Left to Settings | `FR:wizard.defaults.later` |
| A tool that is ready or skipped | Passed with no click | `FR:wizard.start` |

The usual first run on a set-up Mac is zero or one screen.

## Surfaces

One component, `SetupFlow`, draws the screen. Two hosts show it, with the same content.

| Host | When | Build |
| --- | --- | --- |
| **Window** | `git`, `node`, or `gh` is missing (`FR:wizard.gate`) | The whole window on `--gen-color-surface-1`, with no board. Traffic lights and a drag region of `--rx-hh`. The screen is centered in the window. Marked `aria-modal="true"` and `data-rx-modal`. No `Close`, `Back`, or `Skip for now`. |
| **Sheet** | All other times, and from the Setup check of Settings | Fluent `Dialog` (`modalType="modal"`), `DialogSurface`, over the board and `--rx-scrim` |

When the gate lifts, the window fades out and the board fades in behind the sheet (220ms).

### Sheet frame

- Width 520px. Height 460px, fixed, so the frame never jumps between screens.
- Fill `--gen-color-surface-raised`. Radius `--gen-radius-l`. Shadow `--gen-elevation-shadow28`. One 1px hairline in `--gen-color-surface-stroke`.
- Padding `--gen-space-xxl` (32px). The content is centered on the vertical axis.
- `DialogTitle` is not drawn. The surface has `aria-label="Set up Reactor"` and `aria-describedby` on the line.

## Layout of a screen

All centered, top to bottom.

| # | Element | Build | Space after |
| --- | --- | --- | --- |
| 1 | **Progress line**, flush with the top edge, inside the radius | `ProgressBar` (Fluent, `thickness="medium"` drawn at 2px), `--gen-color-primary-on-surface` on `--gen-color-surface-stroke` | |
| 2 | **Close**, top right, 16px in | `Button appearance="subtle"` with `Dismiss16Regular`, label and title `Close` | |
| 3 | **Mark**: 72px circle with the state ring | `Avatar` with the shared avatar build (`chatParts.tsx`) and `ReactorMark mono` | 24px |
| 4 | **State**, one word or two | `--gen-type-caption1-*`, semibold, `--gen-color-text-secondary` | 4px |
| 5 | **Name**, the H1 | `--gen-type-title2-*` (28/36), semibold, `tabIndex={-1}` | 8px |
| 6 | **Line**: what happened and what is next | `--gen-type-body1-*`, `--gen-color-text-secondary`, max 40ch | 20px |
| 7 | **Command** (install screens only) | One `.rx-code` line, centered: the command, then a `Copy16Regular` icon button `Copy command` | 12px |
| 8 | **Fold** (only while it runs, or on an error) | `Disclosure`: `Show terminal` or `Details` | |
| 9 | **Footer**, pinned to the bottom | `Back` (subtle) at left; `Skip for now` (subtle) and the main button (`appearance="primary"`) at right, 8px apart | |

In the window host, the mark is 96px, the H1 stays title2, and the footer sits 40px under the content.

### The mark

The mark follows the avatar rules of Chat (`FR:reactor/chat/read.look.avatar.circle`): a circle, the Catalyst gradient (`--rx-avbg`, cyan to violet from the light ramp, so a white glyph reads in both themes), and the mono glyph at 3/4 of the diameter (54px in 72px). It is the Reactor mark (`{⚛}`), because Reactor is the one asking. The Catalyst mark (`{*}`) does not show: Catalyst setup lives in Settings.

The state ring sits 4px outside the circle, 2px wide. A 20px badge sits on the lower right edge, with a 2px ring in the fill of the sheet so nothing clips it.

| State | Ring | Badge |
| --- | --- | --- |
| Checking | A short arc in `--gen-color-text-secondary` that turns slowly (1.6s a turn) | none |
| Needs install, Needs sign-in, Needs repos | `--gen-color-surface-stroke`, full | none |
| Installing, Signing in | A brand arc (`--gen-color-primary-on-surface`) that turns (0.9s a turn) | none |
| Ready | Brand, full; draws closed in 200ms | Green check (`CheckmarkCircle16Filled`, `--gen-color-status-success-fg`) |
| Error | `--gen-color-surface-stroke`, full | `StatusIcon tone="critical"` |
| Cannot do now (offline) | `--gen-color-surface-stroke`, dashed | none |

The state word (row 4 of the layout) says the same thing as text, so color is never alone (`FR:walk.a11y`).

## Screens

Each screen is one state of one need. Copy is the exact text. Labels are under 10 words.

| Screen | State word | Name (H1) | Line | Under the line | Main button | Other |
| --- | --- | --- | --- | --- | --- | --- |
| **Checking** (open) | `Checking` | `Setting up Reactor` | `Reactor checks this computer.` | | none | `Close` |
| **Needs install** | `Needs install` | `Node` | `Node is not installed. Reactor installs it from Homebrew.` | `brew install node` + copy | `Install Node` | `Skip for now` (optional needs only), `Back` |
| **Installing** | `Installing` | `Node` | `Homebrew installs Node. Type your Mac password in the terminal if asked.` | `Show terminal` (folded) | `Cancel` (`appearance="secondary"`) | |
| **Needs sign-in** | `Needs sign-in` | `Claude Code` | `Sign in so Reactor can run AI actions. The board works without it.` | | `Sign in to Claude` | `Skip for now`, `Back` |
| **Signing in** | `Signing in` | `Claude Code` | `Finish in your browser. Reactor continues by itself.` | `Show terminal` (folded) | `Cancel` | |
| **Needs repos** (fallback) | `Needs repos` | `Choose your repos` | `Your GitHub account shows no repos. Add one by name.` | `Combobox` (Fluent, `multiselect`, placeholder `owner/repo`) | `Use {n} repos` | `Skip for now` |
| **Error** | `Did not finish` | `Claude Code` | `The install did not finish. Homebrew stopped with an error.` | `Details` (folded: the command and the last line of the cause, in code text) | `Try again` | `Skip for now` |
| **Installed, not found** | `Restart needed` | `Node` | `Installed. Reactor needs to restart to see it.` | | `Restart Reactor` | |
| **Offline** | `Cannot do now` | `Claude Code` | `Reactor cannot reach the internet. Installs and sign-ins need it.` | | `Check again` | `Skip for now` |
| **Homebrew missing** | `Needs Homebrew` | `Homebrew` | `Reactor installs tools with Homebrew. Install it first.` | | `Open Homebrew page` (`Open16Regular`) | |
| **Run it yourself** (no terminal panel) | `Needs install` | `Node` | `Run this in your terminal, then check again.` | the command + copy | `Check again` | `Skip for now` |
| **Ready** (last) | `Ready` | `Reactor is ready` | none | | none | |

Rules:

- **Line = what happened, then what is next** (`.xe/standards/content.md` problem message). An optional need adds the cost of a skip as the last sentence (`FR:skip.consequence`).
- **The command shows only on its own screen** (`FR:wizard.main.command`). Nothing installs with no click (`NFR:safe`).
- **`Skip for now` shows only for an optional need** (`claude`, `github-auth`, `claude-auth`), and never in the window host.
- **`Back` shows after the first screen**, and goes to the last need you skipped.
- The H1 is the product name only (`FR:wizard.words`): `Git`, `Node`, `GitHub CLI`, `Claude Code`, `GitHub`. Never `auth`, `item`, `path`, or `token`.

## Flow and motion

```
open ─► Checking ─► first unmet need ─► (click) working ─► Ready badge ─► next need … ─► Reactor is ready ─► close
                          │                    └─► Error ─► Try again
                          └─► Skip for now ─► next need
```

All motion uses Genesis durations and `--gen-ease-deliberate`. Nothing loops but a ring arc while work is live.

| Change | Motion | Time |
| --- | --- | --- |
| Need met (auto-advance) | The ring closes; the badge scales from 0.8 to 1; hold; the content fades out to the left by 8px and the next fades in from the right; the progress line grows | 200ms close, 120ms badge, 500ms hold, 200ms swap |
| Skip or Back | Content swap only, with no hold. Back moves the other way. | 200ms |
| Progress line | Width grows | 220ms |
| Fold opens | Height and fade | 200ms |
| Ready (last) | The ring closes and the dialog fades out | 200ms close, 600ms hold, 200ms fade |

Under `prefers-reduced-motion: reduce`, every move and fade is off. The arcs stand still, and the state word carries the state. The holds stay, so you can read the result before the next screen.

## Keyboard and accessibility

WCAG 2.2 AA, the WAI-ARIA dialog pattern, and the disclosure pattern for `Show terminal` and `Details`.

- **Return** runs the main button (the Mac default button). It does nothing while focus is in the terminal.
- **Esc** closes the sheet. It does nothing in the window host. In the terminal, Esc goes to the terminal.
- **Focus** moves to the H1 on each new screen, so a screen reader reads the name. The terminal keeps its own keys (`useUncontrolledFocus`).
- **Progress** is `n of m ready` for assistive tools only (`FR:wizard.progress`): the `aria-valuetext` of the progress line.
- **Live region** (polite) says each change once: `Node is ready`.
- **Targets** are 24px by 24px or more. The Genesis focus ring shows on every control.
- **Contrast:** text 4.5 to 1 on its fill, in dark and light. The ring, the badge, and the progress line 3 to 1.

## Light and dark

The same tokens in both. The mark keeps its gradient in both (literal light-ramp stops, as Chat does). In light, the sheet is `--gen-color-surface-raised` (white) with the same hairline, and the scrim is `--rx-scrim` at 32%.

## Width

| Window | Sheet | Window host |
| --- | --- | --- |
| 600px | Window less 24px on each side. Padding 24px. H1 title3. | Screen fills the window less 24px on each side. Mark 72px. |
| 900px and more | 520px, centered. It never grows. | Screen 480px wide, centered. Mark 96px. |

## Components

Genesis and Fluent parts only (`FR:wizard.genesis`): `Dialog`, `Avatar`, `Button`, `ProgressBar`, and `Combobox`. No `Spinner`. Shared Reactor parts: `ReactorMark`, the shared avatar, `StatusIcon`, `TermView`.

One new shared part: **`Disclosure`** (`packages/ui/src/disclosure.tsx`). A text button with `ChevronRight16Regular` that turns 90 degrees, `aria-expanded`, and `aria-controls`. Why: the design standard names disclosure as one-build, and no canonical build exists. Setup, Chat, and Settings each build their own today. Add it to the table of canonical components when it lands.

The state ring is a style of the shared avatar (`data-ring`), not a new component.

## Rejected

- **Three steps with lists of tools.** Every need you already met stays on screen as noise. One screen per unmet need shows only what is left.
- **A step indicator with labels.** It counts screens you may never see. One line counts needs.
- **A spinner or a bar for an install.** The ring already says it.
- **Repo and option questions in setup.** Reactor has safe defaults for each. They live in Settings.
- **Tool logos as the mark.** Each vendor logo has its own colors and rules, and five looks read as five apps. One Reactor mark reads as one guide.
- **Closing on Ready with no frame.** You would not see that setup worked. A 600ms frame says it, then leaves.

## Divergences from the spec

- **Needs repos screen.** `FR:wizard.defaults.repos` asks no repo question. This screen shows only when the sign-in reads no repo, where the default is empty and the board has nothing to show.
- **Ready holds 600ms.** `FR:wizard.done` says close at once. The short hold lets you read `Reactor is ready`.
