# Init Render

Render every foundational `.xe/` artifact from its bundled template using the confirmed input set, stripping template instruction blocks and replacing placeholders.

‼️ Write for **Plain Language**: like a human explaining it to a teammate

## Inputs

- Confirmed input set from `init-interview.md` covering project overview, goals, technology preferences, engineering preferences, team roles, product strategy priorities, customer journey (when in scope), competitive context and sweep mode (when in scope), blueprint kickoff opt-in

## Instructions

1. For each template:
   1. Read source
   2. Fill `{project-name}` and `{placeholder}` tokens
   3. Strip `> [INSTRUCTIONS]` blocks
   4. Write to destination

   Templates:
   - `node_modules/@xerilium/catalyst/templates/specs/product.md` → `.xe/product.md`
   - `node_modules/@xerilium/catalyst/templates/specs/customer-journey.md` → `.xe/customer-journey.md` (when in scope)
   - `node_modules/@xerilium/catalyst/templates/specs/competitive-analysis.md` → `.xe/competitive-analysis.md` (when in scope)
   - `node_modules/@xerilium/catalyst/templates/specs/engineering.md` → `.xe/engineering.md`
   - `node_modules/@xerilium/catalyst/templates/specs/architecture.md` → `.xe/architecture.md`
   - `node_modules/@xerilium/catalyst/templates/process/development.md` → `.xe/process/development.md`

2. If `.xe/customer-journey.md` included, ensure `.xe/product.md § Customer Journey` references it
   - If skipped, omit Customer Journey section from `.xe/product.md`

3. Competitive analysis renders under the template's `Evidence rules`. **NEVER write a competitor claim from model knowledge** — no strengths, weaknesses, sentiment, pricing, scale, or named releases that no source in hand supports. Keep `## Evidence rules` verbatim; it is body content, not an instruction block.

   **Seed mode** (default — no sourced sweep ran):
   - One entry per competitor the user named; nothing else
   - `{sweep-date}` → `not yet run`; `{staleness-window}` → `6 months`
   - `{review-date}`, `{sentiment-loved}`, `{sentiment-hated}`, `{sources-with-capture-date}` → `not yet researched`
   - Omit strength/weakness bullets with no user-supplied basis rather than filling them — an empty bullet is worse than a missing one
   - Drop `{category}` / `{who-it-is-for}` from the `_Reviewed:_` line when unknown rather than guessing
   - Analytical sections carry only what the user confirmed; where they confirmed nothing, write `_Not yet analyzed — requires a research sweep._`
   - `{decision-status}` → `unconfirmed AI proposal`; `{assessment-date}` → today

   **Sweep mode** (user opted in): gather primary sources first, then cite and date every claim inline, stamp each `Reviewed:`, set `{sweep-date}` to today, and leave anything a source does not support as `not yet researched`. `{decision-status}` stays `unconfirmed AI proposal` until the owner confirms.

4. Verify:
   - Every in-scope artifact exists under `.xe/`
   - No `{placeholder}` tokens remain — a placeholder with no confirmed value resolves to `not yet researched` or `not yet run`, never to a guess
   - No `> [INSTRUCTIONS]` blocks remain
   - `.xe/product.md` references `.xe/customer-journey.md` when scoped, omits when not
   - `.xe/competitive-analysis.md` (when rendered): every competitor entry carries a `Sources` line, the sweep marker is dated or `not yet run`, every owner-decision section carries a `Status`, and `## Evidence rules` is intact

## Exit Criteria

- [ ] Every in-scope artifact rendered under `.xe/`
- [ ] All placeholders replaced and instructions stripped; no template residue
- [ ] Customer Journey linked or omitted
- [ ] Competitive analysis carries no unsourced claim; unresearched fields read `not yet researched` and owner decisions read `unconfirmed AI proposal`
