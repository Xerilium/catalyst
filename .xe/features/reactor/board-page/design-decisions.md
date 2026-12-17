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
| Type chrome | 13px | Sidebar items, menus, window titles |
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
- Sidebar: new, holds Needs me, milestones, and repos by project with counts (the chips move here). The chip bar returns when the sidebar is hidden.
- Footer and About: no link-styled chrome. The footer line is plain text; About, Settings, and shortcuts live in menus.
- Header buttons: Refresh with icon, Run n as the one primary button, Settings icon button. All 32px. The as-of text sits left of them.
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
- **Layering**: Only the cheat sheet and confirm lists sit inside the board window, so only they ask the host to hide the pane (`FR:read.layer`). Settings and About are separate windows.

### Settings

- **Where**: A separate native window (one instance, 880 by 620, resizable, minimum 640 by 480), opened by the header icon, the menu item `Settings…` (`CmdOrCtrl+,`), or the Add owners button. The board stays visible beside it, so each change is seen live, and the pane never needs hiding. Left nav: Repositories, Owners, Projects (optional). Below 720px wide the nav becomes a row. The window uses the OS frame and title `Settings`.
- **Writes**: Each change writes the policy file the host reads (`FR:reactor/queue-feed/fresh.config`), then re-reads the queue. No restart. The page shows the file path.
- **Live effect**: A change updates the Board preview chip row in Settings at once and the board on return. A toast (status region, 8s) states the effect (`Excluded Prime. 0 PRs left the board.`) and offers Undo. Undo restores the whole policy as it was before the last change.
- **Repositories**: Search and a show filter (All, Included, Excluded, Focus, Ignored). Rows group by owner, then `Added individually`. Each row has an icon button, the repo name with `owner/repo` and open count, `Focus` and `Ignore` toggle chips, an Include switch, and Remove.
  - Include off means Reactor does not read the repo, and the board drops its rows and chip.
  - Focus keeps Autopilot out of the action select. Ignore tells the sweep to skip the repo and shows the `ignored` mark.
  - Remove is enabled only for a repo added by hand. A repo that comes from an owner is excluded, not removed.
  - Add repo: a panel with one field that searches GitHub or takes `owner/repo`. Each result has an Add button; an added repo shows `Added`.
  - Icon picker: a dialog under the icon with a search field, a Recent row, an All grid, and `Use automatic {emoji}`. The field also takes any pasted emoji. Arrow keys move in the grid; `Enter` picks; `Esc` closes.
- **Owners**: List with repo counts and Remove; one field and `Add owner`. Removing an owner takes its repos off the board, and Undo restores them.
- **Projects (optional, P3)**: Ordered list with move up and move down buttons (keyboard-safe, no drag). Order drives chip containers and footer columns.

### About

A small native window (340px wide). macOS: the standard About panel layout: app icon, eyebrow `Catalyst`, `Reactor`, `Version x.y.z (build n)`, the policy path and sign-in host, `Made by Xerilium.`, no buttons (the red button closes it). Windows: the same content plus `Copy version` and `OK` (first focus). `Esc` closes it on both. Opened from the app menu on macOS and from Help on Windows.

### Native chrome

Applies to the app window, not the page code, but the page reads `host.platform` (`darwin`, `win32`, or `linux`) to show the right keys.

- **Titlebar, macOS**: `titleBarStyle: 'hiddenInset'`, traffic lights at x 16, y 16. No separate titlebar: the sidebar top band, the board header, and the pane toolbar form one 52px band, and they are `-webkit-app-region: drag` except their buttons (`no-drag`). With the sidebar hidden, the board header starts 84px in, so it clears the lights. The title is not drawn, but the window title still reads `Reactor (n need you)` for Mission Control and the Window menu. Double-click on the band zooms the window (system behavior).
- **Titlebar, Windows**: `titleBarStyle: 'hidden'` with `titleBarOverlay` (height 40). One full-width 40px bar holds the app icon, the menu labels, the centered window title, and the system caption buttons on the right (reserve `env(titlebar-area-width)`). The overlay colors follow the theme through `setTitleBarOverlay`. Toolbars below are 48px.
- **Menu**: One menu template for both platforms; labels and accelerators differ as below. `CmdOrCtrl` is used in every accelerator. On Windows, a frameless window draws no native menu bar, so the page draws the labels and each label pops the native submenu at its position (`menu.popup`). Alt opens the first menu.
- **Sidebar**: 208px, 180 to 280px wide, drag to resize (8px hit area), double-click the edge resets. Collapses with `Hide Sidebar` and below 1100px window width. On macOS it uses vibrancy (`vibrancy: 'sidebar'`, window background transparent, content columns opaque). On Windows it is a solid `surface-2` (Mica via `backgroundMaterial: 'mica'` is optional, P3). Items are 28px, 13px text, multi-select with a tinted pill; counts on the right.
- **Split pane**: 1px divider, 8px hit area, `col-resize`, arrow-key resize on the focused divider (`role=separator`). Column minimums: sidebar 180, board 720, pane 420.
- **Scrollbars**: macOS uses the system overlay scrollbars and the page never styles them. Windows uses thin neutral bars (`scrollbar-width: thin`).
- **Focus rings**: macOS draws a 3px soft ring at 45% accent, 1px outside the control; Windows draws the Genesis 2px ring. Rows keep the inset 2px ring on both.
- **Appearance**: follows the system through `nativeTheme` with no in-app override by default (`ui.theme` still wins when set). Window background, vibrancy, and the overlay colors change with it.
- **Icon and badge**: A rounded-square app icon (macOS: 824px artwork on a 1024px canvas; Windows: an `.ico` with 16 to 256px sizes). The badge shows the Needs me count (`app.dock.setBadge` on macOS; `setOverlayIcon` on Windows). No badge at 0. No tray icon.
- **No web-page look**: no centered column, no underlined links in chrome, no page-level hover underlines. Links appear only inside content (PR numbers, banner PRs, footer repo links).

| Menu | macOS items and accelerators | Windows items and accelerators |
| --- | --- | --- |
| App (macOS) | `About Reactor`; `Settings…` `Cmd+,`; `Hide Reactor` `Cmd+H`; `Hide Others` `Opt+Cmd+H`; `Show All`; `Quit Reactor` `Cmd+Q` | none |
| File | `Refresh Board` `Cmd+R`; `Run Actions` `Shift+Cmd+R`; `Close Window` `Cmd+W` | `Refresh Board` `Ctrl+R`; `Run Actions` `Ctrl+Shift+R`; `Settings…` `Ctrl+,`; `Close Window` `Ctrl+W`; `Exit` `Alt+F4` |
| Edit | `Undo Mark` `Cmd+Z`; `Redo` `Shift+Cmd+Z`; Cut, Copy, Paste, Select All; `Find…` `Cmd+F` | same with `Ctrl` |
| View | `Hide Sidebar` `Ctrl+Cmd+S`; `Hide PR Pane` `Cmd+\`; `Actual Size` `Cmd+0`; `Zoom In` `Cmd++`; `Zoom Out` `Cmd+-`; `Enter Full Screen` `Ctrl+Cmd+F` | `Hide Sidebar` `Ctrl+B`; `Hide PR Pane` `Ctrl+\`; zoom with `Ctrl`; `Full Screen` `F11` |
| Window | `Minimize` `Cmd+M`; `Zoom`; `Bring All to Front` | `Minimize`; `Maximize` |
| Help | `Keyboard Shortcuts` `?`; `Release Notes`; `Report an Issue` | the same, plus `About Reactor` |

- **Rules**:
  - Menu labels that change with state read `Hide Sidebar` or `Show Sidebar`, `Hide PR Pane` or `Show PR Pane`.
  - Row keys (`j`, `k`, `a`, `c`, `o`, `/`, `g`) are page keys, not menu accelerators, and stay off while a text field has focus.
  - `Undo Mark` runs the last mark undo when no text field has focus; in a text field it runs the text undo.
  - Every accelerator in the page (cheat sheet, tooltips, menus) is written for the platform: `⌘,` on macOS, `Ctrl+,` on Windows. The page never writes `Cmd` on Windows.
  - Code and config never hardcode a path separator: paths show as the OS gives them (`~` form on macOS, `%USERPROFILE%` form on Windows), and the page treats a path as an opaque string.

### Electron constraints to confirm

- **Vibrancy**: only on macOS. It needs a transparent `BrowserWindow` background, and the sidebar element a translucent background; opaque columns must stay opaque or text contrast drops. A native `WebContentsView` for the pane is not translucent, which is why the pane column is opaque.
- **titleBarOverlay**: Windows and Linux only; `symbolColor` and `color` are set at creation and updated with `setTitleBarOverlay`. The overlay sits above page content, so the rightmost toolbar must keep `titlebar-area` padding; here a full-width bar holds it. `app-region: drag` regions swallow clicks, so every button inside needs `no-drag`.
- **Menu**: a frameless Windows window shows no menu bar, so the labels are page HTML that pop native submenus; accelerators still work through the application menu. `toggleSidebar` is not an Electron role, so `Hide Sidebar` is a custom item. Standard roles to use: `about`, `hide`, `hideOthers`, `unhide`, `quit`, `close`, `minimize`, `zoom`, `front`, `cut`, `copy`, `paste`, `selectAll`, `resetZoom`, `zoomIn`, `zoomOut`, `togglefullscreen`, `help`. `undo` and `redo` roles act on text only, so `Undo Mark` is a custom item that falls back to the `undo` role in a text field. Role names are case-insensitive.
- **Zoom roles** act on the focused web contents, so the board and the pane zoom apart.
- **hiddenInset** traffic lights: position with `trafficLightPosition`; fullscreen hides them, so the header padding must drop when the window is in fullscreen.
- **Windows badge**: `setOverlayIcon` needs a rendered image per count; draw it to a canvas in the main process.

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

- **Decision**: One full-width top bar holds title, Scope button, centered search, as-of text, Refresh, Run, and Settings. A Scope popover replaces the sidebar and the chip bar. Settings is one scrolling view inside the main window, organized as projects, sources, repos.
- **Date**: 2026-12-15
- **Why**: The sidebar took board and pane width, and its collapsed rail was cryptic. A popover costs no width, scales to 100+ repos, and the active filters show as removable chips only when on. A second Settings window felt wrong with a maximized main window. Three pages repeated repos and owners; the policy model is projects holding sources, so the page shows that tree once.
- **Rejected**: A segmented switcher (cannot hold repos), a slim rail (no room for 100+ items), a Settings sheet (hides the pane and still needs a page), an Account section (Reactor has no account setting).
- **Evidence**: Owner feedback of 2026-12-15 and the creative director consult of the same day.
- **Refresh and Run**: Refresh is an icon beside the as-of text (read GitHub again). Run is the one labeled action, `Run n actions`, disabled when none is saved.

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
