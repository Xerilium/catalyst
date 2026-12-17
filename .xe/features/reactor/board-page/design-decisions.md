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

- **Decision**: The board's session toast, its unused WIP age field, and its unrendered comment button are dead code and are not ported. Refresh stays as a header button. The ETA stays in Pending AI action. The ask tag comes from the report `tag` first; the tags file is a fallback. The types CI, build, style, and revert, which the board data lacks, take ⚙️, 📦, 🎨, and ⏪.
- **Date**: 2026-12-13
- **Why**: Reactor pulls data on demand, so the owner needs Refresh. One tag source is simpler than two.
- **Rejected**: Porting dead code.
- **Evidence**: Gap list 1.3, 5.13, 5.14, 9.5, 5.6.

## Design direction

- **Decision**: Reactor is a native desktop app first (macOS, then Windows), not a web page in a window. It is calm and dense: flat sections, hairlines, one accent, motion only to explain change. Mockup: `mockup/index.html` (platform and appearance buttons at the top).
- **Date**: 2026-12-13
- **Why**: The owner wants it to feel like a high-quality native app. Parity (every row field, filter, key, and density cue) is fixed; look and structure are open.
- **Rejected**: A card per group with a border (boxes inside boxes, 16px lost per group); a roomier row (fewer rows per screen); Settings as a page that replaces the board or as a modal (the native pane would hide, and macOS and Windows both use a separate Settings window); a centered max-width column (web-page look; the board fills its column); bundled Inter and Space Grotesk fonts (the system font is the native look); the system accent color for all accents (Genesis brand stays the identity; the system accent is not used).
- **Evidence**: Parity checklist; `.xe/product.md` Reactor principles (next move first, quiet by default); the mockup render in light and dark.

### Principles

1. **Hierarchy by weight and color, not boxes.** Needs me groups take the full-strength title and an accent count; other groups take a muted title.
2. **One accent.** Brand purple marks only what is interactive or current: pressed chip, active row, primary button, link, focus ring.
3. **Density is a feature.** Rows stay 32px minimum with one line each. Whitespace goes between groups, not inside rows.
4. **Chrome uses line icons; data keeps emoji.** Repo, type, action, severity, and group marks stay emoji (parity). Buttons and controls use one line-icon set.
5. **Motion explains change.** It never decorates and never delays an action.
6. **Every change is visible and reversible.** Settings and marks show their effect at once and offer Undo.

### Tokens

All values come from Genesis `--gen-` names. The mockup names are aliases; the app uses the Genesis name or, where Genesis has none, records a Genesis gap (see `FR:look.palette.gap`).

| Token | Value | Use |
| --- | --- | --- |
| Type label | 11px, 600, uppercase, +0.06em | Details labels, footer column titles, eyebrow (+0.08em), settings section rows |
| Type meta | 12px | Extras, tags, chips, subtitle, hints, footer |
| Type body | 14px | Subject, details values, inputs, buttons |
| Type group | 15px, 700, heading family | Group titles, count 12px 400 |
| Type dialog | 18px, 700, heading family | Dialog, settings section, empty-state title |
| Type chrome | 13px | Menus, window titles |
| Type page | 20px/24px, 600, system font | `Reactor` heading |
| Fonts | System UI font for body and headings (San Francisco on macOS, Segoe UI Variable on Windows); code Genesis code family | `font-family: system-ui` first; no bundled fonts |
| Spacing | 2, 4, 6, 8, 12, 16, 24, 32 | 4-point scale; nearest Genesis `space-xxs` to `space-xxxl` |
| Radius | 4 tag and select, 6 control, 8 popover and dialog, pill chip | Genesis `radius-s`, `radius-m` |
| Color roles | page, sunk, surface, line, text, muted, accent, chip, ask, ok | `surface-1`, `surface-2`, `surface-raised`, `surface-stroke`, `text-primary`, `text-secondary`, `brand-50`, `brand-160`, `status-warning-*`, `status-success-fg` |
| Motion | 120ms hover and press; 200ms expand, chevron, toggle, toast; 280ms dialog; `cubic-bezier(.2,0,0,1)` | Properties: background, border-color, opacity, transform, grid-template-rows |
| Icons | Fluent System Icons, regular, 16px, 1.5px stroke, `currentColor` | Chevron, search, refresh, settings, plus, trash, close, back, check, up, down, filter |
| Elevation | Genesis `shadow16` | Menu, popover, dialog, toast |

### What changes versus today

- Fonts: the bundled Inter and Space Grotesk go; the system font replaces them. This supersedes the shell fonts FR and `FR:look.type` sizes only in the page title (20px) and the new chrome size (13px).
- Width: no centered column. `FR:look.width` (1600px) is superseded; the board fills its column.
- Header: eyebrow `Catalyst` (11px label, muted) over `Reactor` (20px). It is the fixed, draggable toolbar, not part of the scrolling list. `PR board` is gone from the heading and the window title. `Xerilium` shows only in About and the footer line.
- Footer and About: no link-styled chrome. The footer line is plain text; About, Settings, and shortcuts live in menus.
- Header buttons: Refresh with icon and the Settings icon button. All 32px. The as-of text sits left of them.
- Subtitle and the Marked line share one row, so a mark never moves the list.
- Groups: no card. A 36px header with a hairline, a rotating chevron, the title, and the count. Content expands over 200ms.
- Toolbar: search (320px, `/` hint) and Needs me and Milestone on one line; repo containers on the next. Chips are 26px, with no box around a container; a hairline separates containers.
- Rows: hover tint, hairline between rows, 3px accent bar for the active row. Fields, widths, and order do not change. Extras follow `FR:open.rows.extras` order.
- Details: an inset tinted panel under the subject, label column 11px uppercase.
- Accent: `brand-50` in both themes. Genesis `primary-on-surface` is `#4c2a86` on `#1f1f1f` in dark (about 1.6 to 1), so the mockup used it wrongly before. The page already uses `brand-50`.
- New: Settings, About, loading skeleton, first-run, error, filtered-none, and queue-empty screens, rate-limit bar, reduced-motion rules.

### Rules a spec author can test

- **Brand**: The heading is an `h1` that reads `Reactor`. A line above it reads `Catalyst`. The window title is `Reactor (n need you)`, or `Reactor` when n is 0. `Xerilium` appears in the footer line and in About only.
- **Hide empty groups**: After every filter, a group with zero rows is not rendered: no header, no count, no empty box. The rule covers Needs me, repo, milestone, and search. The saved open or closed state of that group does not change (`FR:keep.owner`). Group order does not change. The group returns when a row matches again.
- **Filtered-none**: When no group remains, the page shows `No PRs match.`, one removable chip for each active filter, and a `Clear filters` button. The filter bar and the footer stay. The subtitle reads `0 of N open PRs shown.`
- **Focus after a filter change**: Focus stays on the chip or field the owner used, even though the bar re-renders.
- **Queue empty**: The page shows `Nothing waits on you.` and a Refresh button. First run (no owner and no repo): the page shows an `Add an owner` button and an `Add a repo` button that open Settings.
- **Loading**: Skeleton groups with three skeleton rows each, a 2px indeterminate bar, and the host's step line in a status region. The own-repos line, with a link that opens Settings, shows in loading, empty, and error states.
- **Error**: Icon, one-line cause, `Retry`, and `Open Settings`. The message names the host's error text.
- **Rate limit**: A warning bar under the header reads `Rate limited. Retry at HH:MM.` The list stays below it.
- **Motion**: Durations and easing are the tokens above. Under `prefers-reduced-motion: reduce`, transitions and animations are off: groups and details open and close at once, the chevron jumps, the loading bar and skeleton are static. Nothing is conveyed by motion alone.
- **Group collapse**: Collapsed content is not focusable and is hidden from assistive tech.
- **Targets**: Controls are at least 24px tall; header buttons are 32px; chips are at least 24px.
- **Keyboard**: Every new control is a tab stop in visual order. `Cmd+,` or `Ctrl+,` opens Settings. `Esc` closes the topmost layer: picker, add panel, dialog, Settings. Focus returns to the control that opened it.
- **Layering**: Only the cheat sheet and confirm lists sit inside the board window, so only they ask the host to hide the pane (`FR:read.layer`). Settings shows in the board window; About is the native panel.

### Genesis gaps to send to Genesis feedback

- Dark `primary-on-surface` fails contrast on `surface-1` (from the values copied into the mockup).
- Motion duration and easing values, and the `space-*` values: not checked against `values.css` (not readable from this session). The spec author must confirm each; where Genesis has none, record the gap and keep the tokens above.
- The mockup was not run in a browser here: no render check of light, dark, or narrow was done.

## Execution engine is its own feature

- **Decision**: The sweep cycle, workers, coverage check, executor for Refresh, Assist, and comments, live server start, and Needs me badge are not part of this page. They move to a later feature.
- **Date**: 2026-12-13
- **Why**: The page shows and saves marks. Running them is a separate job with its own risks.
- **Rejected**: Folding the engine into the page spec.
- **Evidence**: Gap list section 13; creative director build order, phase 4.

## One top bar, a scope picker, and an in-window Settings view

- **Decision**: One full-width top bar holds title, Scope button, centered search, as-of text, Refresh, and Settings. A Scope popover replaces the sidebar and the chip bar. Settings is one scrolling view inside the main window, organized as projects, sources, repos.
- **Date**: 2026-12-15
- **Why**: The sidebar took board and pane width, and its collapsed rail was cryptic. A popover costs no width, scales to 100+ repos, and the active filters show as removable chips only when on. A second Settings window felt wrong with a maximized main window. Three pages repeated repos and owners; the policy model is projects holding sources, so the page shows that tree once.
- **Rejected**: A segmented switcher (cannot hold repos), a slim rail (no room for 100+ items), a Settings sheet (hides the pane and still needs a page), an Account section (Reactor has no account setting).
- **Evidence**: Owner feedback of 2026-12-15 and the creative director consult of the same day.
- **Refresh**: Refresh is an icon beside the as-of text (read GitHub again). An action runs as soon as the owner picks it, so there is no Run button.

## Collections, Includes, and a Settings with no Ignored and no sources card

- **Decision**: A named bucket of owners and repos is a Collection, not a Project (it collided with GitHub Projects). Its owners, repos, and wildcards are its Includes. The GitHub sources card and the Ignored concept are gone. Config keys are `queue.collections` and `queue.collection-icons`; the old `queue.projects` and `queue.project-icons` still read.
- **Date**: 2026-12-15
- **Why**: The content strategist rejected Group (the board already has PR groups) and Workspace (it implies a switchable context). The sources card was read-only and remove-only; an Include is a source, so adding and removing happen in the collection that uses it. Ignored overlapped `queue.exclude` and `queue.exclude-repos`.
- **Ignored**: An old `queue.ignore` repo reads as `queue.exclude-repos`, and an `owner/repo#n` entry as `queue.exclude`. The app never writes the key and keeps it in the file.
- **Wildcards**: `*` works in a collection entry and in `queue.owners`. GitHub search takes no wildcard owner, so an owners entry with `*` resolves against the repos and owners the policy already names. An entry that matches nothing known reads nothing.
- **Icon picker**: The whole Emojibase set, nine categories, tabs and search, in a layer over the page so no card clips it. No Recent, no paste field.
- **Settings while open**: Refresh and the rail are disabled; the search box stays, because it filters Settings.
- **Evidence**: Owner feedback of 2026-12-15, content strategist and creative director consults.

## About ribbons are moving WebGL veils, not SVG bands

- **Decision**: One canvas draws the About ribbons with a small hand-written WebGL shader and no library. Each ribbon is a strip whose width vector turns in depth; the shader lights one edge, fades the fill, and adds fine strands. The dark card adds light (`screen`); the light card multiplies color.
- **Date**: 2026-12-16
- **Why**: The owner rejected the SVG bands as flat blocks of color. Gradient-filled paths cannot show a twist, an edge-on fold, or light that adds where ribbons cross.
- **Cost**: Seven ribbons, two draws each, at most 30 frames a second and twice the pixel density. The loop stops off screen, in a hidden tab, and under reduced motion, which shows one still frame.
- **No WebGL**: The canvas hides and the card stays clean.
- **Rejected**: three.js (a heavy dependency for seven strips); canvas 2D (no shade across a strip without many gradient fills each frame); a raster crop of the mockup (does not scale, move, or follow the theme).

## The app resolves; the board never explains

- **Decision**: No footer lines for live validation, stalled, or not shown. The app classifies those PRs itself. Own PRs with a live validation checklist sit in Needs live test. Each stalled row carries a flat clock-alarm chip with the reason on hover. PRs the app rules keep from asking the owner sit in one closed group, Others' PRs, last.
- **Date**: 2026-12-16
- **Why**: The owner wants the app to drive PRs and to see only what needs them. A footer count asks the owner to resolve a rule the app can resolve, and a silent rule hides PRs.
- **Rejected**: A filter chip for stalled (the app should act on it later); writing the `Needs: Live test` label from the app (an outward GitHub write that stays with the owner); deleting hidden PRs from view with no way to see them.
- **Evidence**: Owner feedback, 2026-12-16; product manager and creative director review.

## Groups stay flat; two-level groups are a proposal

- **Decision**: Every group keeps one header level. Two-level headers (a parent header over child headers, like `Autopilot` over `needs sweep` and `in progress`) are not built.
- **Date**: 2026-12-16
- **Why**: The PR board only shares a prefix in flat titles (`Needs Autopilot · approved`, `Autopilot · needs sweep`, `Autopilot · in progress`). Nesting adds a second open state to keep and sub-headers the owner would read as explanation. Counts under a closed Others' PRs already cost one line.
- **Rejected**: Others' PRs split into Drafts, Approved by you, Focus repos, and Does not ask you. The row reason says it. Merging the two Autopilot groups: it drops a signal the owner uses (sweep needs the owner).
- **Evidence**: Creative director and product manager review, 2026-12-16.
- **Proposal, when a group passes about 25 rows**: add optional `parent` to a group definition; the page draws a 13px semibold parent header with a chevron and a total count, children indented 16px with the same header style, and the saved state keeps one flag per id.

  ```text
  v Autopilot                         9
      > needs sweep                   3
      v in progress                   6
          row ...
  > Others' PRs                      22
  ```

## Two-level groups replace flat groups

- **Decision**: Groups nest one level: a parent header with a rolled-up count over sub-group headers (`Needs review`, `Needs Autopilot`, `Autopilot`, `Waiting on others`). Settings offers `Layered` (default) and `Flat`; Flat titles sub-groups `Parent: Child`. Supersedes "Groups stay flat; two-level groups are a proposal".
- **Date**: 2026-12-16
- **Why**: The owner asked for it. The flat set grew to 14 groups and three prefix families (`Needs Autopilot ·`, `Autopilot ·`, Pending AI action as a catch-all). The owner reads the parent as the step and the child as the state.
- **Rejected**: Sub-headers in Needs me groups only (the lens needs the same shape everywhere); three levels; a parent field on the row (the tree fixes the parent of each leaf, so the row stays one `group` id); an Others' PRs group (its rows now sit in Waiting on others by status, or stay off the board).
- **Evidence**: Owner request, 2026-12-16; product manager and creative director review (header 13px semibold muted, 16px indent, `aria-expanded` and `aria-controls` on both levels, closed parent keeps the child state).

## Pending AI action holds only queued work; Others' PRs is gone

- **Decision**: Pending AI action holds a PR only while the owner has a saved action or comment on it. The 17 unreviewed PRs of others moved to Needs review > Pending AI review, and the 7 own PRs with open threads moved to Needs Autopilot > Needs attention. The Others' PRs group is removed: another person's draft goes to Waiting on others > Draft, a PR the owner approved goes to Pending merge, and a PR that does not ask the owner stays off the board. `queue.show-others` is ignored.
- **Date**: 2026-12-16
- **Why**: Audit of the saved list (261 rows): none of the 24 Pending AI action rows had a saved action, an agent session, or an ETA, so the group named work that nobody was doing. Others' PRs mixed four reasons the owner could not act on. The hidden rule needs no toggle: the owner can read the count in the footer line.
- **Rejected**: Keeping a Settings toggle for Others' PRs (no group left to toggle); Sweep in progress from the holder (no holder or session was set on any row; the WIP label is the verified signal).
- **Evidence**: `~/.catalyst/cache/queue.json` audit, 2026-12-16.

## Commands per repo, with bundled guidance for an empty field

- **Decision**: Only a repo that is not a Catalyst repo has Sweep, Review, and Update commands, saved per repo as JSON text in `queue.repo-commands`. A Catalyst repo's commands are fixed. An empty Review or Update runs guidance copied word for word from the owner's own PR sweep worker for a non-Catalyst repo (its `sweep-ftk.md`, steps 2 and 3), bundled as data in `packages/queue/src/commands.ts` with its source and each change. An empty Sweep runs Update on a PR the owner authored and Review on any other, the rule of that worker.
- **Date**: 2026-12-17
- **Why**: The owner runs one process for these repos and asked Reactor to reuse it, not to invent a second. Bundled data keeps Reactor free of any personal path.
- **Rejected**: Reading the worker file from disk at run time (no other user has it), and a global command for every non-Catalyst repo (repos differ).
- **Evidence**: The owner's request of 2026-12-17.
- **Changes to the source**: `{pr}` follows the command name, `FinOps toolkit users` reads `{repo} users`, and "own PR" means a PR the signed-in owner authored.

## One config file, and state apart from it

- **Decision**: Every setting lives in `.xe/config/reactor.json` in the home folder. Runtime state (cache, saved actions, banners, dispatch records, the log, the Sweep Manager folder) lives in `.xe/reactor`. The project lookup is gone; a file found there once is copied to the user file once.
- **Date**: 2026-12-17
- **Why**: All Xe apps keep configuration in `.xe/config`, and one file leaves no doubt which file Settings writes.
- **Rejected**: `.catalyst` in the home folder (Catalyst does not use it), and the Electron user data folder (it has no place in the web shell).
- **Evidence**: The owner's decision of 2026-12-17.

## Every layer opens beside the PR pane

- **Decision**: One rule for every layer: popovers, menus, tooltips, dialogs, flyouts, and toasts open in the region beside the PR pane and never enter its strip. Fluent layers mount in a layer region that ends where the pane starts and holds fixed layers, so a dialog centers on the board and its backdrop dims the board only. Flyouts open full height at the end edge of the board column. The pane hides only for Settings and Monitoring.
- **Date**: 2026-12-17
- **Why**: The pane is a native view that paints above the page, so any layer over it had to hide it. The owner saw the pane vanish each time the groups guide opened. A layer that never overlaps the pane needs no hide at all.
- **Rejected**: Hiding the pane while a layer overlaps it (the old rule; the pane flashed away), and drawing each layer in the native view (no Fluent styling, no focus management).
- **Evidence**: The owner's review of 2026-12-17.

## The groups guide as a scannable list

- **Decision**: The guide is a 400px flyout. A search box sits under the title. Each parent is a block with its board emoji, title, count, and sentence; its sub-groups sit under it on a 1px guide line, indented like the board, each with title, count, and sentence. A brand `You act` tag marks each group where the owner acts next, in the color of the board's needs-me counts. The group the guide opened at has the selection tint. No intro paragraph beyond one line.
- **Date**: 2026-12-17
- **Why**: The old drawer was a wall of equal-weight text that hid the board's hierarchy and its markers. The owner reads the guide to find one group fast; the board's own icons, colors, and nesting make the match instant.
- **Rejected**: Cards per group (too much chrome for 26 short items), a two-column table (sentences wrap badly at 400px), and a modal dialog (covers the board the owner is trying to read).
- **Evidence**: The owner's review of 2026-12-17.

## Notifications tray above the capacity gauge

- **Decision**: A bell tile sits in the rail above the capacity gauge, with the unread count in the rail's count pill. A new notice shows as a toast beside the bell, pointing at it, for 5 seconds; an error stays until dismissed. The bell opens a popover list beside the rail: newest first, a Fluent icon by kind, the text, the time, and a Dismiss button; `Mark all read` and `Clear all` in its header. When the rail is hidden, the bell moves to the start of the top bar and the toast shows under it. Notices last for the session only.
- **Date**: 2026-12-17
- **Why**: Toasts at the bottom-left corner were easy to miss and gone for good after 5 seconds. A tray keeps what the owner missed, and the toast beside the bell teaches where it went.
- **Rejected**: A full-height flyout for the list (far from the bell that opened it), toasts at the top-right (over the pane), and a store across launches (old notices are noise).
- **Evidence**: The owner's review of 2026-12-17.
