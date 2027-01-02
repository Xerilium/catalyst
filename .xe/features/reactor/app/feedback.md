# Feedback: reactor/app

## Suggested tasks

- A browser-only run (`pnpm dev`) for developers
  - **Why**: It helps developers only, so it has no requirement.
- A queue file that replaces GitHub for demos
- The `/api/progress` feed for read progress

- Genesis feedback: Fluent UI needs inline styles, so the page policy allows `style-src 'unsafe-inline'`
  - **Why**: A nonce through Fluent's renderer provider would let the policy drop it. Genesis could ship that setup.
- Genesis feedback: `ui.theme` has no desktop source beyond the address query
  - **Why**: The locked window has no address bar, so the owner cannot set the theme. A config-file or settings provider would fix it.
- Remove the `resolve.dedupe` lines in `apps/reactor/vite.config.ts` and the vitest configs once Genesis installs from the registry
  - **Why**: Linked from a checkout, Genesis brings its own React and Fluent UI copies.
