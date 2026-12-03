---
issue: 345
status: explore
---

# Explore: Move Catalyst onto Arc

Spec-only exploration. No code or spec changes. Refs [#345](https://github.com/Xerilium/catalyst/issues/345), [Arc #10](https://github.com/Xerilium/arc/issues/10), [Arc PR 30](https://github.com/Xerilium/arc/pull/30) (draft).

Sources: Catalyst `origin/main` (9dcccb29), Arc `origin/main` plus the Arc PR 30 `docs/design/public-api.md`, and the Arc lead's answers. Arc was read only.

## Summary

- Catalyst ported its engine, actions, AI providers, and logging into Arc on 2026-11-18. Catalyst still carries its own copy.
- Plan: migrate Catalyst to ESM and Vitest (#345), then replace the copy with `@xerilium/arc` (Arc #10).
- Catalyst has diverged since the port. Port-back into Arc comes before deletion, not after.
- Plan against Arc's object API (`Arc`, `PlaybookRun`, `RunStore`), not today's free functions.

## Findings

- **Divergence.** Nine Catalyst commits touching ported paths landed after the port (#301, #303, #304, #312, #313, #314, #335, and spec-only follow-ups).
  - Arc `main` lacks three git actions that Catalyst ships: `check-run`, `label-merge`, `pr-list`.
  - Catalyst-only code in ported paths: `src/playbooks/template/catalyst-package.ts` and the `catalyst://` resolver.
  - Specs differ in 10 of the shared features (playbook-engine, playbook-actions-git/io/controls, playbook-definition, playbook-template-engine, ai-provider, cli-engine, blueprint, design-decisions). `logging` and `error-handling` are identical.
- **ESM is not a runtime blocker.** Arc PR 22 added a `default` export condition, so `require('@xerilium/arc')` works on Node 22.12+. The blockers are Jest (cannot load an ESM-only dependency without experimental VM modules, and mocks of it are unreliable) and `ts-jest` under `module: commonjs`. Catalyst's own code could stay CommonJS in production; the test runner cannot.
  - Recommendation: still do ESM. It removes the interop layer for good and matches Arc. But gate Arc adoption on Vitest, not on a fully ESM published package.
- **Import surface into the engine is small.** Outside `src/playbooks`, only `src/cli` (4 imports: `Engine`, `ExecutionContext`, `PlaybookProvider`, `Playbook` types) and `scripts/` (3 type imports) reach in. `src/check`, `src/traceability`, and `src/ai/plugin` import nothing from the engine. This is the cheapest part of the migration.
- **Tests.** About 163 test files. Roughly 36 use Jest mock APIs and 13 use hoisted `jest.mock(`. About 84 test files carry `@req` links to `playbook-*` or `ai-provider*`; those move with the code to Arc.
- **Arc API is changing shape (PR 30, draft).** `Engine`, `PlaybookProvider.getInstance()`, `createAIProvider`, `getMockProvider`, `setHostPackage`, `listRuns`, and `getRun` all go. Replacements are `Arc.create(options)`, `arc.run()` returning a `PlaybookRun`, `arc.runs`, `arc.ai`, `arc.playbooks`, `arc.checks`, `ArcOptions.{logger, protocols, hostPackage, providers}`. No compatibility layer.
- **Arc lead answers.**
  - No embeddable CLI class. Catalyst keeps its own CLI shell and calls `Arc.create()` / `arc.run()`.
  - Arc owns logging (`Logger`, `ConsoleLogger`, `LogLevel`, `ArcOptions.logger`). Catalyst `config-settings` stays in Catalyst.
  - `catalyst://` is registered by Catalyst through `ArcOptions.protocols`. Arc ships `arc://`. The name of Arc's scheme is the Arc lead's call.

## Plan A: ESM and Vitest migration (#345)

Order matters: each step leaves the suite green.

1. **Baseline.** Record the Jest pass count and coverage. The CI baseline script (`.github/scripts/check-test-baseline.mjs`) reads Jest JSON; port it in step 5.
2. **Vitest alongside Jest.** Add `vitest.config.ts` (aliases, `tests/setup.ts`, 80% thresholds, same include and exclude). Run both until step 5. Risk: duplicate `*.test.ts` discovery. Mitigate with separate scripts, no config sharing.
3. **Convert tests by API.** `jest.fn/spyOn/mock` to `vi.*`. Hoisted `jest.mock` and `jest.requireActual` need manual review (13 files). `__dirname` in tests becomes an `import.meta.url` helper. Do this in batches by directory (`tests/playbooks`, `tests/ai`, `tests/cli`, `tests/unit`, rest), one commit each.
4. **ESM source.** `"type": "module"`; tsconfig `module` and `moduleResolution` to `NodeNext`; `outDir` stays. Replace `__dirname`/`__filename` (about 70 files) and real `require()` calls (triage first; many hits are strings in templates). Keep `.js` specifiers.
5. **Entry points and scripts.** Convert `launchers/*.js` (published `bin` shims) and `scripts/*.ts`. Verify the packed tarball runs under plain Node: `npm pack`, install, run `catalyst --version`.
6. **Remove Jest.** Drop `jest`, `ts-jest`, `@types/jest`, `jest.config.js`; update `package.json` scripts, `ci.yml`, baseline script, and docs and standards that name Jest.
7. **Verify.** Build, type-check, lint, tests, `catalyst check`, pack-and-run.

Risks:

- **Path aliases** (`@/`, `@core/`, ...) need resolution in build output, not just Vitest. Use `tsc-alias` (as Arc does) or drop aliases for relative imports.
- **Compiled output sits beside source** (`outDir: ./src`). `.js` next to `.ts` confuses resolution in ESM. Prefer moving to `dist/`; this changes `files` in `package.json` and plugin layout. Decide in step 4.
- **Plugin and bootstrap.** `src/ai/plugin/bootstrap.ts` and the launchers run before install in some paths; they must stay runnable on a plain Node.
- **Mock semantics.** Vitest module mocks are per file and ESM-live. Tests that relied on Jest's CommonJS `require` caching can pass or fail differently.
- **`.xe/rollouts` and spec traceability.** `@req` annotations are test-file comments; the move is mechanical but run `catalyst check` after every batch.

What blocks Arc adoption: step 3 (Vitest) and step 6. Steps 4 and 5 can follow in parallel with Plan B if Node 22.12+ is the supported floor.

## Plan B: Depend on `@xerilium/arc` (Arc #10)

Prereqs: Plan A steps 1-3 done; Arc published (npm trusted publisher, owned by Michael) or installable from git (Arc PR 22).

1. **Close drift before cut-over.** Diff each ported area against Arc `main`; port Catalyst-only changes into Arc (separate Arc PRs, owned by the Arc lead). Known: three git actions; PRs #301, #303, #304, #313, #314, #335 behavior. Conformance fixtures Arc ships should pass against Catalyst's playbooks.
2. **Cut-over on a branch with history kept.** Use `git filter-repo` from the Catalyst clone for any extraction work (per Arc #10); do not copy files. Catalyst itself only deletes.
3. **Add the dependency** and a small host module, `src/arc/host.ts`, that builds one `Arc` per process:
   - `Arc.create({ hostPackage: '@xerilium/catalyst', protocols: { catalyst: <abs package root> }, logger, runsDir, providers? })`
   - registers Catalyst actions, if any remain, with `arc.playbooks.registerAction`
   - registers Catalyst checks with `arc.checks.register`
4. **Switch imports** (below), delete the ported source and tests, run the suite.
5. **Drop Catalyst's copies of the specs** (below) and fix `dependencies:` lists and `@req` links that pointed at them.

### Import changes

| Today in Catalyst                                           | After                                                                                           |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `new Engine(...)` in `src/cli`                              | `Arc.create(options)` in the host module; `arc.run(...)` returns `PlaybookRun`; use `.result()` |
| `PlaybookProvider.getInstance()`                            | `arc.playbooks`                                                                                 |
| `ExecutionContext`, `Playbook` types                        | Arc public types (`Playbook`, `PlaybookStep`, `ActionMetadata`)                                 |
| `setHostPackage`, `catalyst-package.ts`                     | `ArcOptions.hostPackage`                                                                        |
| `catalyst://` resolver                                      | `ArcOptions.protocols`                                                                          |
| `LogManager`, `ConsoleLogger` from `@core/logging`          | Arc `Logger`/`ConsoleLogger`, passed as `ArcOptions.logger`                                     |
| `createAIProvider`, `getMockProvider`                       | `arc.ai.get(name)`; `new MockAIProvider()` in `ArcOptions.providers` (tests)                    |
| `scripts/` type imports (`dependencies`, `action-metadata`) | Arc public types, or drop                                                                       |
| `CatalystError`                                             | Unchanged for now (see decisions)                                                               |

### Specs: delete, keep, decide

| Disposition          | Features                                                                                                                                                                                                                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Delete (Arc owns)    | `playbook-definition`, `playbook-yaml`, `playbook-template-engine`, `playbook-engine`, `playbook-actions-ai`, `-controls`, `-data`, `-git`, `-io`, `-scripts`, `playbook-demo`, `ai-provider`, `ai-provider-claude`, `-copilot`, `-cursor`, `-gemini`, `-ollama`, `-openai`, `logging` |
| Keep (Catalyst owns) | `ai-plugin`, `req-traceability`, `cli-init`, `config-settings`, `context-storage`, workflow and context features, `pull-request-workflow`, `repo-labels`, `session-status`, `feedback-loop`, `devops-*`, `e2e-gate`, `init-*`, `agents`, `documentation`                               |
| Slim down            | `cli-engine`: keep the Catalyst command shell; drop engine behavior owned by Arc. `blueprint.md`: remove deleted nodes; show Arc as an external dependency. `design-decisions.md`: keep Catalyst decisions only                                                                        |
| Pending              | `error-handling` (Genesis common error layer); `github-provider` (Arc also has it; confirm per file before deleting); `cli-check` (see Decisions)                                                                                                                                      |

Before deletion, any Catalyst spec with a feature-specific FR under a deleted parent (for example `pull-request-workflow` citing `playbook-actions-git` FRs) must re-point or restate the requirement. Run `catalyst check`; the orphan-link rule finds them.

Tests: delete tests for deleted features. Keep `tests/playbooks/features/*` (workflow playbook tests); they exercise Catalyst playbooks through Arc. Keep fixtures only if a kept test uses them.

### Risks

- Arc API drift while PR 30 is draft. Mitigation: one host module is the only importer of Arc; everything else sees a small Catalyst-owned interface. A rename then costs one file.
- Behavior drift hidden by tests that move away. Mitigation: run Catalyst's playbook-level tests (`tests/playbooks/features`) against Arc before deleting engine tests.
- Messages-API path removal in Claude provider (PR 30 breaking change). Catalyst callers of `maxTokens` or `AIProviderUnavailable` need review.
- Install path. `arc://` and `catalyst://` resolution under global and `npx` installs (#303) must be re-verified.
- First publish gate: Arc not on npm yet. Fall back to the git-install form until it is.

## Plan C: Planning against Arc PR 30

- Only the host module touches Arc. Catalyst code asks for `Arc`-shaped capabilities through a thin local type.
- Do not rename `CatalystError`. It is on hold until Genesis supplies a shared error layer.
- Keep `catalyst://`. Do not adopt `arc://` in Catalyst playbooks until the Arc lead names the scheme.
- Nothing here depends on Arc PRs 22-30 merging. Steps that need a PR 30 API are marked "after Arc refactor" and queue behind it; port-back and Plan A do not.

## Decisions for Michael

AUQ was unavailable; conservative defaults taken and logged.

1. **`cli-check` ownership.** Arc PR 25 specs a check registry (`arc.checks`); Catalyst owns `cli-check` today. Default: Catalyst keeps `cli-check` (the command and rules); Arc owns only the registry. Needs a joint call with the Arc lead.
2. **Compiled output location.** Default: keep `outDir: ./src` through the ESM step; move to `dist/` only as a separate change.
3. **Node floor.** Default: Node 22.12+ (matches Arc). Lets CommonJS code `require` Arc during transition.
4. **`github-provider`.** Default: leave it in Catalyst until a file-by-file comparison shows Arc's copy is a superset.
5. **Port-back owner.** Default: the Arc lead takes Arc PRs for Catalyst-only changes; Catalyst supplies a diff list (this document's "Divergence").
6. **`error-handling`.** Default: untouched until Genesis publishes its layer.

## Order of work

1. Plan A steps 1-3 (Vitest)
2. Plan B step 1 (port-back), in parallel
3. Plan A steps 4-7 (ESM)
4. Plan B steps 2-5 after the Arc object API lands
