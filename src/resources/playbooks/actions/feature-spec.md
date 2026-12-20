# Write Spec

Create or update feature specifications.

‼️ If **execution-mode** is `spec-review`, `final-review`, or `autonomous`, skip clarifying AUQs (Step 1) and auto-approve; EXCEPT under `spec-review`, still present the final spec-approval AUQ (Step 7) and STOP for the user

‼️ Write for **Plain Language**: like a human explaining it to a teammate

## Inputs

- `feature-id`: Kebab-cased ID of the feature being spec'd
- `execution-mode`: `interactive`, `checkpoint-review`, `spec-review`, `final-review`, or `autonomous`

## Instructions

1. Execute @node_modules/@xerilium/catalyst/playbooks/actions/auq.md to collect the following for each feature (batch 4Qs/loop, avoid phased Qs unless required):
   - Q1: **Purpose** — 1-4 options for the mission statement
     - For new features: proposed mission statements
     - For existing features: "Keep as-is" (recommended) unless the feature's scope or vision changes or the existing Purpose is overly specific (then rewrite it to vision level); new scenarios and FRs never justify a Purpose edit
     - Never add scenario, FR, or capability detail to Purpose
   - Q2: **Dependencies** — confirm upstream feature dependencies
     - Prevent reverse dependencies (NEVER list downstream consumers)
   - Q3: **Data Model precision** (skip if no entities) — identify likely entities, list names, and ask how detailed they want to be in the spec. Recommend based on criticality/exposure. Options:
     - **Precise** — Exact names, all fields, allowed/defaults, validation, relationships locked. Use when entities are load-bearing or external callers depend on the exact shape.
     - **Standard** — Exact names, key fields and constraints; descriptions and validation where they aid understanding. Use for typical features.
     - **Logical** — Descriptive names, high-level shapes only. Use for internal scaffolding or exploratory designs.
     - **Select individually** — Different precision per entity. Offer only when the feature has 2+ entities.
   - Q4+: **Scenarios and constraints** — one question per scenario or architecture constraint being created, updated, or removed:
     - Show proposed FR ID & text (no markdown formatting)
     - Each scenario decomposes into sibling FRs ordered outside-in: `.{interface-name}`, `.input`, `.schema`, `.{behavior-name}`, `.output`; omit any that don't apply
     - Use literal `.input`/`.output` by default; domain names allowed when clearer
     - Use short interface labels (`mobile`, `web`, `mcp`, `cli`, `api`, `{file-format}`), outermost-first (e.g., `.web` before `.api`); ONLY describe contract, NOT implementation
     - Each FR (except input/output) is one normative (MUST/SHOULD/MAY) line stating WHAT, not HOW; multi-statement FRs split into siblings or nested bullets
     - Strip filler. Drop: that, in order to, additionally, also, simply, is able to. Use active voice with a named owner as actor ("Validator rejects X" not "X is rejected" or "System rejects X"). Every word earns its place — if removing it preserves meaning, remove it.
     - Options: "Approve scenario + FRs", "Approve scenario + review FRs", or others as appropriate
     - Continue until all FRs/constraints are approved
   - Qn: **Data Model entities** — for each entity (skip primitives), present the entity FR at the precision chosen in Q3 (name + description if applicable + summarized field list); options: "Approve entity + fields" / "Approve entity, review fields separately" / "Review each individually". For ambiguous cases (one large entity vs split, naming choice), ask one targeted question. If a major new entity emerged during scenario design that wasn't in the Q3 list, treat it as the "ambiguous case" and confirm precision for it specifically.
2. Confirm ALL Qs are approved (none skipped; repeat AUQ loops as needed)
3. Generate full `spec.md` for this feature using template `node_modules/@xerilium/catalyst/templates/specs/spec.md`
4. **Downstream review** — for each consumer from Step 1.7, classify in rollout Notes as (a) no impact or (b) impact — add task under `#### {downstream-feature-id}`. Skip when Step 1.7 was skipped.
5. **Boy Scout log** — for any FR added beyond approved Phase 0 scope, append `- Boy Scout: {what} — {why}` to the rollout's `## Notes` before writing the FR.
6. Verify integrity and completeness: every scenario, FR, dependency, and constraint is reflected per template instructions and @node_modules/@xerilium/catalyst/standards/catalyst-traceability.md
   - **Purpose**: confirm 1-3 sentences, vision-stable (valid as scenarios evolve), no scenario/FR restatement
   - **Scenario opening**: confirm actor/need/value sentence only — no FR preview
   - **Actor**: confirm each actor is a recognized persona OR the product by name; never "System" or a generic undefined role
   - **Interface ordering**: confirm interface FRs appear FIRST under each scenario, before `input`, then `schema`, behaviors, and `output` LAST — no FR follows `output`; `output` only when the interfaces emit output
   - **Interface layering**: confirm layered external interfaces (A calls B) are root-sibling FRs, not nested; same-kind interfaces MAY group under one `@kind` FR
   - **Interface scope**: confirm interface/input/output FRs exist only for surfaces being locked against drift (external, cross-feature `@req`, etc.); no `@function` FR for internal functions/types; silently-breakable internal surfaces (persisted files, wire formats) keep their interface FR
   - **Interface order**: confirm interface FRs sit at the top of the scenario, outermost surface first
   - **Relied-on only**: confirm FRs define what users and dependent systems can rely on; implementation detail appears only when externally observable or must be exact for the outcome to hold (internal types, algorithm steps otherwise omitted)
   - **Scenario vs FR**: confirm decisions and single-scenario details are FRs (nested when refining another FR), not their own scenarios
   - **Constraint vs FR**: confirm Architecture Constraints hold no behavior a test can observe — move those to FRs
   - **Shaping**: confirm ID is generally one clear word (nested in its area folder), the feature has one distinct purpose, nothing is guessed, and each scenario owns its interfaces with no FR imposing a requirement on another scenario
   - **Direct deps only**: confirm frontmatter `dependencies` and External Dependencies list only what this feature itself calls or reads
   - **Behavior verbs**: confirm behavior FRs use `{actor} MUST/SHOULD/MAY {behavior}` form; `{actor}` is the owner that IMPLEMENTS the behavior (not the element acted upon) and should stay consistent within a scenario
   - **Interface/input/output/schema verbs**: confirm these FRs do NOT use MUST/SHOULD/MAY — they declare addresses or data only
   - **Output is a leaf**: confirm `output` has no nested behavioral FRs; behavior that shapes the output is a sibling behavior FR before `output`
   - Prefix interface, input, and output with those terms when the ID does not use them (e.g., `Interface:`)
   - Confirm every FR states WHAT, not WHY (justification belongs in the scenario) or HOW (mechanics belong in the action/code), with **exactly one MUST/SHOULD/MAY per FR/NFR**; multiple normative statements MUST split into sibling or nested FRs
   - **Detail placement**: confirm requirement-bearing detail is a nested (dot-namespaced, indented) FR — traceable — not a plain sub-bullet; sub-bullets carry only non-normative clarification
   - **Deps format**: confirm `@req` links are nested blockquote bullets (`> - @req ...`) under their owning FR, never inline in prose
   - **Rule examples**: run `npx catalyst check {feature-id} --fix` and fix every finding left. Bad → good for each `spec.*` rule:
     - `spec.one-req` — ✗ `Component MUST give the action the focus ring and a target at least 24px tall` · ✓ `Component MUST give the action the focus ring` + nested `.target`: `Component MUST make the action at least 24px tall`
     - `spec.actor` — ✗ `System MUST declare the label key` · ✓ `Route MUST declare the label key`
     - `spec.opener` — ✗ `A feature needs typed rows back. Covers settle, bound, and abandon.` · ✓ `Developer needs to run a set of queries as one operation so that the page stays within the service's limits.`
     - `spec.refs` — ✗ `Component MUST chart it (@req FR:chart.type-routing.hierarchy)` · ✓ `Component MUST chart it` with `> - @req FR:chart.type-routing.hierarchy` nested below
     - `spec.req-position` — ✗ `@req` blockquote after a nested detail bullet, or indented off the FR's content indent · ✓ `  > - @req ...` as the first lines under the FR bullet (`--fix` moves it)
     - `spec.slots` — ✗ `FR:chart.input: Chart MUST receive rows` · ✓ `FR:chart.input: Rows (@req FR:$row) — one per data point`
     - `spec.description` — ✗ missing, or over 120 characters · ✓ one-line fragment of at most 120 characters
     - `spec.instructions` — ✗ a leftover `> [INSTRUCTIONS]` block from the template · ✓ block deleted once the section is written
     - `spec.placeholder` — ✗ `# Feature: {feature-name}` or `title: [feature-name]` · ✓ the real feature name
     - `spec.sections` — ✗ drop `## External Dependencies` when empty · ✓ keep all five H2s and write "None" where empty
     - `spec.deps-sorted` — ✗ `dependencies: [logging, error-handling]` · ✓ `dependencies: [error-handling, logging]` (`--fix` sorts it)
     - `spec.ste-sentence` — ✗ `Command MUST read the file, parse it, and print every finding for the developer to review in order` · ✓ `Command MUST print each finding` + nested FRs for the rest
     - `spec.output-nested` — ✗ `FR:build.output` with nested `FR:build.output.sorted`: `Command MUST sort rows` · ✓ sibling `FR:build.sort`: `Command MUST sort rows` placed before `FR:build.output`
     - `spec.output-last` — ✗ `FR:build.output` followed by `FR:build.report` · ✓ `FR:build.report` placed before `FR:build.output`
     - `spec.ste-rationale` — ✗ `Command MUST cache the result because reads are slow` · ✓ `Command MUST cache the result` + nested `Rationale: Reads are slow.`
   - **Review-only examples** (`catalyst check` can't judge these; reviewers do):
     - No skill duplicates — ✗ feature `devops-review` that re-specs PR sweep and review · ✓ use `/catalyst:pr-sweep`, and escalate any gap to the Catalyst lead instead of writing a feature
     - Docs owned by the component — ✗ `docs-site` FR listing which pages and playgrounds exist · ✓ `docs-site` is infra only; each component feature carries its own `@doc` or playground FR
     - Actor owns the behavior — ✗ `Report MUST list each finding` (the thing acted upon) · ✓ `Command MUST list each finding` (the owner that implements it)
     - Purpose stays put — ✗ `Shows Hierarchy, Charge breakdown, and Providers tabs with KPIs and a Sankey.` · ✓ `Help practitioners attribute cost to the account that owns it. Ends at account structure; allocation rules live elsewhere.`
     - Code comments link, don't restate — ✗ `// Resource-group views also count resources, so the KPI row shows how many sit inside.` · ✓ `// @req FR:services/general/accounts.kpis.resource-count`
   - **Plain Language**: write Purpose, scenarios, and FRs to the Plain Language principle in `.xe/engineering.md` — no legalese, stacked qualifiers, or undefined coined terms
   - Confirm every FR has an observable signature — a test or external check could detect a violation. Drop clauses that are aspirational or describe runtime behavior with no artifact-level trace (those belong in action playbooks).
7. Execute @node_modules/@xerilium/catalyst/playbooks/actions/auq.md to present full spec for final approval. Repeat steps 1–7 for each feature in scope; in `autonomous` execution mode, commit after each feature approval via @node_modules/@xerilium/catalyst/playbooks/actions/workflow-commit.md with `feature-id` = primary feature, `files` = `[.xe/features/{feature-id}/spec.md]` (plus design-decisions.md and others when touched), `description` = summary of what the spec change established.

## Exit Criteria

- [ ] `npx catalyst check {feature-id}` reports no findings for every spec touched — REQUIRED, never skipped
- [ ] All specs finalized, written to disk, and user-approved (auto-approved for `final-review` and `autonomous` execution mode; `spec-review` still requires user approval at this gate)
- [ ] FRs use the sibling FR shape ordered outside-in (interfaces / input / schema / behaviors / output) where applicable
- [ ] Entities documented as `$`-prefix entity FRs in the `## Data Model` section of `spec.md`
- [ ] Finalized specs do NOT reference downstream features (reverse dependencies)
- [ ] Finalized specs are "living" documents that represent the desired state and do NOT reference updates or changes from a previous state
- [ ] Specs use `@req` requirements traceability annotations for upstream dependencies
- [ ] No FR IDs were changed or removed without explicit user approval and, if approved, all downstream `@req` annotations in specs where identified and added to the in-progress plan to be addressed before closure
- [ ] Every Step 1.7 consumer is classified (a) or (b) in rollout Notes; (b) outcomes have tasks under `#### {downstream-feature-id}`
- [ ] Any FR added beyond approved Phase 0 scope is logged in rollout Notes as `Boy Scout: {what} — {why}`
