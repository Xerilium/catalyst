---
issue: 345
status: explore
---

# Explore: Move Catalyst onto Arc

Spec-only exploration. No code or spec changes. Refs [#345](https://github.com/Xerilium/catalyst/issues/345), [Arc #10](https://github.com/Xerilium/arc/issues/10), [Arc PR 30](https://github.com/Xerilium/arc/pull/30) (open; design may still change).

Sources: Catalyst `origin/main` (9dcccb29), Arc `origin/main` plus the Arc PR 30 `docs/design/public-api.md`, and the Arc lead's answers. Arc was read only.

## Summary

- Catalyst ported its engine, actions, AI providers, and logging into Arc between 2026-11-18 and 2026-11-23. Catalyst still carries its own copy.
- Plan: migrate Catalyst to ESM and Vitest (#345), then replace the copy with `@xerilium/arc` (Arc #10).
- Catalyst has diverged since the port. Port-back into Arc comes before deletion, not after.
- Plan against Arc's object API (`Arc`, `PlaybookRun`, `RunStore`), not today's free functions.

## Findings

- **Divergence.** Ten Catalyst commits touching ported paths landed after the port (#301, #302, #303, #304, #312, #313, #314, #335, and spec-only follow-ups). Nearly every ported file also differs textually (import style and extensions), so a plain diff is noisy: compare behavior, not bytes.
  - Arc `main` lacks three git actions that Catalyst ships: `check-run`, `label-merge`, `pr-list`.
  - Catalyst-only code in ported paths (Arc has no equivalent of Catalyst `Config`, so actions reading `CATALYST_CHECKS_TOKEN` or `CATALYST_ACP_COMMAND` need an Arc option or host injection): `src/playbooks/template/catalyst-package.ts` and the `catalyst://` resolver.
  - Specs differ in 10 of the shared features (playbook-engine, playbook-actions-git/io/controls, playbook-definition, playbook-template-engine, ai-provider, cli-engine, blueprint, design-decisions). `logging` and `error-handling` are identical.
- **ESM is not a runtime blocker.** Arc PR 22 added a `default` export condition, so `require('@xerilium/arc')` works on Node 22.12+. The blockers are Jest (cannot load an ESM-only dependency without experimental VM modules, and mocks of it are unreliable) and `ts-jest` under `module: commonjs`. Catalyst's own code could stay CommonJS in production; the test runner cannot.
  - Recommendation: still do ESM. It removes the interop layer for good and matches Arc. But gate Arc adoption on Vitest, not on a fully ESM published package.
- **Import surface into the engine is small.** Outside `src/playbooks`, only `src/cli` (imports of the engine, execution context, playbook provider, and playbook types) and `scripts/` (three imports, at least one of them a runtime import) reach in. Re-count per file when starting step 4 of Plan B. `src/check`, `src/traceability`, and `src/ai/plugin` import nothing from the engine. This is the cheapest part of the migration.
- **Tests.** About 190 test files. Roughly 49 use Jest mock APIs and 24 use hoisted `jest.mock(`. About 84 test files carry `@req` links to `playbook-*` or `ai-provider*`; those move with the code to Arc.
- **Arc API is changing shape (PR 30).** `Engine`, `PlaybookProvider.getInstance()`, `createAIProvider`, `getMockProvider`, and `setHostPackage` all go (`listRuns` and `getRun` never shipped). Replacements are `Arc.create(options)`, `arc.run()` returning a `PlaybookRun`, `arc.runs`, `arc.ai`, `arc.playbooks`, `arc.checks`, `ArcOptions.{logger, protocols, hostPackage, providers}`. No compatibility layer.
- **Arc lead answers.**
  - No embeddable CLI class. Catalyst keeps its own CLI shell and calls `Arc.create()` / `arc.run()`.
  - Arc owns logging (`Logger`, `ConsoleLogger`, `LogLevel`, `ArcOptions.logger`). Catalyst `config-settings` stays in Catalyst.
  - `catalyst://` is registered by Catalyst through `ArcOptions.protocols`. Arc ships `arc://`. The name of Arc's scheme is the Arc lead's call.

## Plan A: ESM and Vitest migration (#345)

Order matters: each step leaves the suite at the recorded baseline (`known-test-failures.json` lists existing failures).

1. **Baseline.** Record the Jest pass count and coverage. The CI baseline script (`.github/scripts/check-test-baseline.mjs`) reads Jest JSON; port it in step 2 so CI can read Vitest output while both runners exist.
2. **Vitest alongside Jest.** Add `vitest.config.ts` (aliases, `tests/setup.ts`, 80% thresholds, same include and exclude). Run both until step 5. Risk: duplicate `*.test.ts` discovery. Mitigate with disjoint includes: Vitest runs only the directories already converted, Jest runs the rest, and each file belongs to exactly one runner.
3. **Convert tests by API.** `jest.fn/spyOn/mock` to `vi.*`. Hoisted `jest.mock` and `jest.requireActual` need manual review (24 files). `__dirname` in tests becomes an `import.meta.url` helper. Do this in batches by directory (`tests/playbooks`, `tests/ai`, `tests/cli`, `tests/unit`, rest), one commit each.
4. **ESM source.** `"type": "module"`; tsconfig `module` and `moduleResolution` to `NodeNext`; `outDir` stays. Replace `__dirname`/`__filename` (about 70 files across `src/`, `tests/`, and `scripts/`; only a handful in `src/`) and real `require()` calls (triage first; many hits are strings in templates). Keep `.js` specifiers.
5. **Entry points and scripts.** Convert `launchers/*.js` (published `bin` shims) and `scripts/*.ts`. Verify the packed tarball runs under plain Node: `npm pack`, install, run `catalyst --version`.
6. **Remove Jest.** Drop `jest`, `ts-jest`, `@types/jest`, `jest.config.js`; update `package.json` scripts, `ci.yml`, baseline script, and docs and standards that name Jest.
7. **Verify.** Build, type-check, lint, tests, `catalyst check`, pack-and-run.

Risks:

- **Path aliases** (`@/`, `@core/`, ...) need resolution in build output, not just Vitest. Use `tsc-alias` (as Arc does) or drop aliases for relative imports.
- **Compiled output sits beside source** (`outDir: ./src`). `.js` next to `.ts` confuses resolution in ESM. Prefer moving to `dist/`; this changes `files` in `package.json` and plugin layout. Decide in step 4.
- **Plugin and bootstrap.** `src/ai/plugin/bootstrap.ts` and the launchers run before install in some paths; they must stay runnable on a plain Node.
- **Mock semantics.** Vitest module mocks are per file and ESM-live. Tests that relied on Jest's CommonJS `require` caching can pass or fail differently.
- **`.xe/rollouts` and spec traceability.** `@req` annotations are test-file comments; the move is mechanical but run `catalyst check` after every batch.

What blocks Arc adoption: steps 1-3 (Vitest), because Jest cannot load the ESM-only dependency. Steps 4-6 are not blockers if Node 22.12+ is the floor. Plan A also converts tests and code that Plan B deletes: convert the kept tests first and delete the rest rather than migrating them.

## Plan B: Depend on `@xerilium/arc` (Arc #10)

Prereqs: Plan A steps 1-3 done; Arc published to npm (trusted publisher set up by Michael). Git install (Arc PR 22) is for development only: Arc builds in `prepare`, which is unsafe for users installing a released Catalyst.

1. **Close drift before cut-over.** Diff each ported area against Arc `main`; port Catalyst-only changes into Arc (separate Arc PRs, owned by the Arc lead). Known: three git actions; PRs #301, #302, #303, #304, #312, #313, #314, #335 behavior. Conformance fixtures Arc ships should pass against Catalyst's playbooks. Also plan: how the 27 built-in playbooks are found (Arc makes `builtInPlaybookDirs` internal; Catalyst must register its own playbook folder through the catalog), and the `scripts/generate-*` and `build.ts` pipeline that reads the current engine.
2. **Cut-over on a branch with history kept.** Arc #10 asks that history be kept using `git filter-repo`; that applies to code moved into Arc, not to this repo. In Catalyst, the change is deletions plus the host module.
3. **Add the dependency** and a small host module, `src/arc/host.ts`, that builds one `Arc` per process:
   - `Arc.create({ hostPackage: '@xerilium/catalyst', protocols: { catalyst: <abs package root> }, logger, runsDir, providers? })`
   - registers Catalyst actions, if any remain, with `arc.playbooks.registerAction`
   - does not register `src/check` rules: those are spec-document rules for `catalyst check`, not playbook checks, so `arc.checks` does not apply unless Arc and Catalyst agree otherwise (see Decisions)
4. **Switch imports** (below), delete the ported source and tests, run the suite.
5. **Drop Catalyst's copies of the specs** (below) and fix `dependencies:` lists and `@req` links that pointed at them.

### Import changes

| Today in Catalyst                                           | After                                                                                                                                                                                                                              |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new Engine(...)` in `src/cli`                              | `Arc.create(options)` in the host module; `arc.run(...)` returns `PlaybookRun`; use `.result()`                                                                                                                                    |
| `PlaybookProvider.getInstance()`                            | `arc.playbooks`                                                                                                                                                                                                                    |
| `InputParameter`, `ExecutionOptions`, `Playbook` types      | Arc public types (`Playbook`, `PlaybookStep`, `ActionMetadata`)                                                                                                                                                                    |
| `setHostPackage`, `catalyst-package.ts`                     | `ArcOptions.hostPackage`                                                                                                                                                                                                           |
| `catalyst://` resolver                                      | `ArcOptions.protocols`                                                                                                                                                                                                             |
| `LogManager`, `ConsoleLogger` from `@core/logging`          | Arc `Logger`/`ConsoleLogger`, passed as `ArcOptions.logger`                                                                                                                                                                        |
| `createAIProvider`, `getMockProvider`                       | `arc.ai.get(name)`; `new MockAIProvider()` in `ArcOptions.providers` (tests)                                                                                                                                                       |
| `scripts/` type imports (`dependencies`, `action-metadata`) | Arc public types, or drop                                                                                                                                                                                                          |
| `CatalystError`                                             | Unchanged for now. Arc exports its own error class, so `instanceof CatalystError` checks in the CLI (`src/cli/index.ts`, `run.ts`) will not match Arc errors; add a mapping at the host boundary until a shared error layer exists |

### Specs: delete, keep, decide

| Disposition          | Features                                                                                                                                                                                                                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Delete (Arc owns)    | `playbook-definition`, `playbook-yaml`, `playbook-template-engine`, `playbook-engine`, `playbook-actions-ai`, `-controls`, `-data`, `-git`, `-io`, `-scripts`, `playbook-demo`, `ai-provider`, `ai-provider-claude`, `-copilot`, `-cursor`, `-gemini`, `-ollama`, `-openai`, `logging` |
| Keep (Catalyst owns) | `ai-plugin`, `req-traceability`, `cli-init`, `config-settings`, `context-storage`, workflow and context features, `pull-request-workflow`, `repo-labels`, `session-status`, `feedback-loop`, `devops-*`, `e2e-gate`, `init-*`, `agents`, `documentation`                               |
| Slim down            | `cli-engine`: keep the Catalyst command shell; drop engine behavior owned by Arc. `blueprint.md`: remove deleted nodes; show Arc as an external dependency. `design-decisions.md`: keep Catalyst decisions only                                                                        |
| Pending              | `error-handling` (pending a shared error layer from Genesis); `github-provider` (Arc also has it; confirm per file before deleting); `cli-check` (see Decisions)                                                                                                                       |

Before deletion, any Catalyst spec with a feature-specific FR under a deleted parent (for example `pull-request-workflow` citing `playbook-actions-git` FRs) must re-point or restate the requirement. Run `catalyst check`; the orphan-link rule finds them.

Tests: delete tests for deleted features. Keep `tests/playbooks/features/*` (workflow playbook tests); they exercise Catalyst playbooks through Arc. Keep fixtures only if a kept test uses them.

### Risks

- Arc API drift while PR 30 is open. Mitigation: one host module is the only importer of Arc; everything else sees a small Catalyst-owned interface. A rename then costs one file.
- Behavior drift hidden by tests that move away. Mitigation: run Catalyst's playbook-level tests (`tests/playbooks/features`) against Arc before deleting engine tests.
- Messages-API path removal in Claude provider (PR 30 breaking change). Catalyst callers of `maxTokens` or `AIProviderUnavailable` need review.
- Install path. `arc://` and `catalyst://` resolution under global and `npx` installs (#303) must be re-verified.
- First publish gate: Arc not on npm yet. Until it is, use git install in development only.

## Plan C: Planning against Arc PR 30

- Only the host module touches Arc. Catalyst code asks for `Arc`-shaped capabilities through a thin local type.
- Do not rename `CatalystError`. It is on hold until a shared error layer is supplied by the Genesis effort.
- Keep `catalyst://`. Do not adopt `arc://` in Catalyst playbooks until the Arc lead confirms it. Arc PR 30 (decision 18) proposes `arc://`.
- Plan A and Plan B step 1 do not depend on Arc PRs 22-30 merging. Plan B steps 3-5 use the PR 30 object API and queue behind the Arc refactor ("after Arc refactor"); add "Arc object API released" to the Plan B prerequisites.

## Decisions for Michael

Conservative defaults taken for each.

1. **`cli-check` ownership.** Arc PR 25 specs a check registry (`arc.checks`) for playbook checks; Catalyst owns `cli-check` today. Default: Catalyst keeps `cli-check` (the command and rules); Arc owns only the registry. Needs a joint call with the Arc lead.
2. **Compiled output location.** Default: keep `outDir: ./src` through the ESM step; move to `dist/` only as a separate change.
3. **Node floor.** Default: Node 22.12+ (Arc declares `>=22`; Catalyst declares no `engines` field today, so add one). Lets CommonJS code `require` Arc during transition.
4. **`github-provider`.** Default: leave it in Catalyst until a file-by-file comparison shows Arc's copy is a superset.
5. **Port-back owner.** Default: the Arc lead takes Arc PRs for Catalyst-only changes; Catalyst supplies a diff list (this document's "Divergence").
6. **`error-handling`.** Default: untouched until the shared error layer is published.

## Order of work

The order is a preference; steps 4-7 of Plan A do not block adoption.

1. Plan A steps 1-3 (Vitest)
2. Plan B step 1 (port-back), in parallel
3. Plan A steps 4-7 (ESM)
4. Plan B steps 2-5 after the Arc object API lands

When the decisions land, fold the outcomes into the affected specs and delete this note.
