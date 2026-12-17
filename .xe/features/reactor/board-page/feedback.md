# Feedback: reactor/board-page

## Follow-ups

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
- Genesis feedback: no 13px body size
  - **Why**: The board banner text is 13.6px. The page uses body1 minus 1px.
