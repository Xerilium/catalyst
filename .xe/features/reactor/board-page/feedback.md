# Feedback: reactor/board-page

## Suggested tasks

- A next-in-queue line
- A read count on the loading line

- Genesis feedback: no list row in `@xerilium/genesis-ui`
  - **Why**: The page composes its own row from Fluent UI and `--gen-` values in `packages/ui/src/genesis.tsx`. A shared row would replace it with one re-export.
- Genesis feedback: no row or selection role values
  - **Why**: Row hover and selected tint use `--gen-color-surface-2`, the nearest role. A named selected-row value would say what it means.
- Genesis feedback: no document reset
  - **Why**: `ThemeRegion` paints its own box only. The page adds `body { margin: 0; background }` itself.
- Genesis feedback: `ErrorBoundary` fallback is unstyled, English-only, and skips the i18n catalog
  - **Why**: The crash screen cannot match the theme or follow `i18n.lang`.
- Genesis feedback: no plural helper for catalog strings
  - **Why**: The string table uses `prOne` and `prMany` keys chosen in code.
- Genesis feedback: no static `values.css` link for HTML mockups
  - **Why**: The mockup copies the token values and a test checks them. After release, link the published `values.css` and drop the copy.
- Genesis feedback: `--gen-color-primary-on-surface` is unreadable in dark mode
  - **Why**: It resolves to `brand-120` (`#4c2a86`) on `surface-1` (`#1f1f1f`), a ratio of 1.5 to 1. The page uses `--gen-color-brand-50`, which reads in both modes, until Genesis fixes the role.
- Genesis feedback: no loading, skeleton, or spinner component
  - **Why**: The Catalyst repo health block keeps its height while it reads with Fluent skeleton rows. Apply Genesis loading components when available.
- Genesis feedback: no 13px body size
  - **Why**: The board banner text is 13.6px. The page uses body1 minus 1px.

- About ribbons: a visible artifact where ribbons line up on the same pixels
  - **Why**: Two ribbons that cross or overlap on the same pixels flicker or show a hard edge. It looks like depth ordering (z-fighting) between translucent surfaces. The owner likes the ribbons as they are, so the render is not changed. To fix later, give each ribbon its own depth offset or sort and blend them with depth write off. Dropping the two top ribbons is an option that removes most overlaps.
- Repo-specific config over the user file
  - **Why**: A project `.xe/config/reactor.json` could layer over `.xe/config/reactor.json` in the home folder: project over user, per key, and Settings still writes only the user file. Not built: Reactor reads one file today.
- Sweep Manager agent definition is the owner's own
  - **Why**: The bundled manager and worker definitions are copied word for word from the owner's PR sweep and point to files and a comms standard of that setup. A generic manager agent from Catalyst would replace them.
- Sweep Manager limit and the sweep driver limits overlap
  - **Why**: `queue.agent.maxWorkers` and the driver keys `queue.agent.maxSessions` and `queue.agent.maxServers` all cap concurrent work. One key should win.
- The Sweep Manager start runs `claude --agent` with no terminal
  - **Why**: `claude` without `-p` is interactive. It starts detached with no terminal, so the session may end at once. A live check of the first start is open.
