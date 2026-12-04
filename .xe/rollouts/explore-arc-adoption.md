---
issue: 345
status: explore
---

# Explore: Move Catalyst onto Arc

Spec-only exploration. No code or spec changes. Refs [#345](https://github.com/Xerilium/catalyst/issues/345), [Arc #10](https://github.com/Xerilium/arc/issues/10), [Arc PR 30](https://github.com/Xerilium/arc/pull/30) (open; proposal only: the object API is specified, not implemented).

Sources: Catalyst `origin/main` (9dcccb29), Arc `origin/main` plus the Arc PR 30 `docs/design/public-api.md`, and the Arc maintainer's answers. Arc was read only.

## Summary

- Arc was bootstrapped with Catalyst's engine specs on 2026-11-18 (Arc #1), and the code (engine, actions, AI providers, logging) landed on 2026-11-23 (Arc #11). Catalyst still carries its own copy.
- Plan: migrate Catalyst to ESM and Vitest (#345), then replace the copy with `@xerilium/arc` (Arc #10).
- Catalyst has diverged since the port. Port-back into Arc comes before deletion, not after.
- Plan against Arc's object API (`Arc`, `PlaybookRun`, `RunStore`), not today's free functions.

## Findings

- **Divergence.** Ten Catalyst commits touch ported paths or specs after the 2026-11-18 bootstrap: #301, #302, #303, #304, #307 (`cli-engine` spec only), #312, #313, #314, #335, and #337 (comment-only `@req` repoints). Some predate the 2026-11-23 code port (for example #304 added `check-run` and `pr-list` on 2026-11-19) and Arc is still missing them. Nearly every ported file also differs textually (`.js` specifiers, alias rewrites), so a plain diff is noisy: normalize imports first, then compare behavior, not bytes.
  - Arc `main` lacks three git actions that Catalyst ships: `check-run`, `label-merge`, `pr-list`.
  - Catalyst-only code in ported paths: `src/playbooks/template/catalyst-package.ts` and the `catalyst://` resolver.
  - **Config coupling (#312).** Ported code reads Catalyst's `Config` (`@core/config`): `check-run-action.ts` reads `Config.env.CATALYST_CHECKS_TOKEN`, `acp-provider.ts` reads `Config.env.CATALYST_ACP_COMMAND`, and `merge-policy.ts` and `pr-get-action.ts` import it. Arc has no `Config`, and Arc PR 30 (decision 13) rules out global config and env-only paths. Port-back of `check-run`, `merge-policy`, and ACP needs a handoff: constructor or `ArcOptions` values (for example a checks token, an ACP command, merge-policy settings) that the Catalyst host fills from `Config`. No `CATALYST_*` names in Arc.
  - Specs differ in 10 of the shared features (playbook-engine, playbook-actions-git/io/controls, playbook-definition, playbook-template-engine, ai-provider, cli-engine, blueprint, design-decisions). `logging` and `error-handling` are identical.
- **ESM is not a runtime blocker.** Arc PR 22 added a `default` export condition, so `require('@xerilium/arc')` works on Node 22.12+. The blockers are Jest (cannot load an ESM-only dependency without experimental VM modules, and mocks of it are unreliable) and `ts-jest` under `module: commonjs`. Catalyst's own code could stay CommonJS in production; the test runner cannot.
  - The claim holds only while Arc's module graph has no top-level `await` (Arc PR 22 added the condition because `require()` failed before it). After adoption, add a smoke check to Catalyst CI (`node -e "require('@xerilium/arc')"`) and ask Arc to keep that guarantee in its conformance suite.
  - Recommendation: still do ESM. It removes the interop layer for good and matches Arc. But gate Arc adoption on Vitest, not on a fully ESM published package.
- **Import surface into the engine is small.** Outside `src/playbooks`, `src/cli` has four imports: `InputParameter` (`commands/dynamic.ts`), and `PlaybookProvider`, `Engine`, `ExecutionOptions` (`commands/run.ts`). `scripts/` has three: two type imports in `generate-action-registry.ts` (`ActionMetadata`, `PlaybookActionDependencies`) and one runtime `PlaybookProvider` import in `generate-playbook-schema.ts`; `build.ts` also checks the compiled `playbook-provider.js` path. Kept code also reaches the ported layer through `@core/logging` (six `src/cli` files) and `src/ai/index.ts`, which re-exports `createAIProvider` and `getMockProvider`. Re-count per file when starting step 4 of Plan B. Today `src/check`, `src/traceability`, and `src/ai/plugin` import nothing from the engine; `src/check` gains an `arc.checks` import once Decision 1 lands. This is the cheapest part of the migration.
- **Tests.** About 193 test files. Roughly 49 use Jest mock APIs and 24 use hoisted `jest.mock(`. About 84 test files carry `@req` links to `playbook-*` or `ai-provider*`; those move with the code to Arc.
- **Arc API is changing shape (PR 30).** `Engine`, `PlaybookProvider.getInstance()`, `createAIProvider`, `getMockProvider`, and `setHostPackage` all go . Replacements are `Arc.create(options)`, `arc.run()` returning a `PlaybookRun`, `arc.runs`, `arc.ai`, `arc.playbooks`, `arc.checks`, `ArcOptions.{logger, protocols, hostPackage, providers}`. No compatibility layer. (`listRuns` and `getRun` exist only in unmerged Arc PRs 23 and 24; Catalyst does not import them.)
- **Arc maintainer answers.**
  - No embeddable CLI class. Catalyst keeps its own CLI shell and calls `Arc.create()` / `arc.run()`.
  - Arc owns logging (`Logger`, `ConsoleLogger`, `LogLevel`, `ArcOptions.logger`). Catalyst `config-settings` stays in Catalyst.
  - `catalyst://` is registered by Catalyst through `ArcOptions.protocols`. Arc ships `arc://` (accepted in Arc PR 30, decision 18).

## Plan A: ESM and Vitest migration (#345)

Order matters: each step must add no new failures against the known-failures baseline (`npm test` is red on `main`; `.github/known-test-failures.json` keys known failures by test name and suite path).

1. **Baseline.** Record the Jest pass count and coverage. The CI baseline script (`.github/scripts/check-test-baseline.mjs`) reads Jest JSON and the known-failures file uses Jest suite paths.
2. **Vitest alongside Jest.** Add `vitest.config.ts` (aliases, `tests/setup.ts`, 80% thresholds). Run both until step 6. A converted file (`vi.*`) cannot run under Jest and an unconverted one cannot run under Vitest, so every batch in step 3 changes both configs: the batch's directory is added to Vitest `include` and to Jest `testPathIgnorePatterns`, in the same commit. CI runs both runners. Port `check-test-baseline.mjs` here, because step 2 is the first step that runs a Vitest suite in CI: it must read both report shapes and map moved suite paths in the known-failures file.
3. **Convert tests by API.** `jest.fn/spyOn/mock` to `vi.*`. Hoisted `jest.mock` and `jest.requireActual` need manual review (24 files for `jest.mock(`, plus 3 for `jest.requireActual`). `__dirname` in tests becomes an `import.meta.url` helper. Scope to tests that survive cut-over; tests for features Plan B deletes (about 84 files carry `@req` links to `playbook-*` or `ai-provider*`) stay on Jest until they are deleted. Do this in batches by directory (`tests/playbooks`, `tests/ai`, `tests/cli`, `tests/unit`, rest), one commit each.
4. **ESM source.** `"type": "module"`; tsconfig `module` and `moduleResolution` to `NodeNext`; `outDir` stays. Replace `__dirname`/`__filename` (78 files: 8 in `src/`, 64 in `tests/`, 3 in `scripts/`, 3 in `launchers/`; scope to code that survives cut-over) and real `require()` calls (triage first; many hits are strings in templates). Keep `.js` specifiers.
5. **Entry points and scripts.** Convert `launchers/*.js` (published `bin` shims) and `scripts/*.ts`. Verify the packed tarball runs under plain Node: `npm pack`, install, run `catalyst --version`.
6. **Remove Jest.** Drop `jest`, `ts-jest`, `@types/jest`, `jest.config.js`; update `package.json` scripts, `ci.yml`, baseline script, and docs and standards that name Jest.
7. **Verify.** Build, type-check, lint, tests, `catalyst check`, pack-and-run.

Risks:

- **Path aliases** (`@/`, `@core/`, ...) need resolution in build output, not just Vitest. `scripts/build.ts` already runs `tsc-alias`; what changes is making it emit ESM-valid specifiers, and giving Vitest the same aliases.
- **Compiled output sits beside source** (`outDir: ./src`). `.js` next to `.ts` confuses resolution in ESM. `scripts/build.ts` already assembles a `dist/` from `src/` with `rsync` (resources and non-TS files), so the open change is where `tsc` writes its output: moving `outDir` to `dist/` changes `files` in `package.json`, the build script, and plugin layout. Do it as a separate change after the ESM move (Decision 2).
- **Plugin and bootstrap.** `src/ai/plugin/bootstrap.ts` and the launchers run before install in some paths; they must stay runnable on a plain Node.
- **Mock semantics.** Vitest module mocks are per file and ESM-live. Tests that relied on Jest's CommonJS `require` caching can pass or fail differently.
- **`.xe/rollouts` and spec traceability.** `@req` annotations are test-file comments; the move is mechanical but run `catalyst check` after every batch.

What gates Arc adoption: steps 1-3 (Vitest), because Jest cannot load the ESM-only dependency. That is the single gate. Steps 4-6 do not block it if Node 22.12+ is the floor. Steps 3 and 4 are scoped to what survives cut-over; code and tests that Plan B deletes are not migrated.

## Plan B: Depend on `@xerilium/arc` (Arc #10)

Prereqs: Plan A steps 1-3 done (for the surviving tests); Arc published to npm (trusted publisher set up by the Catalyst maintainer); for steps 3-5, the Arc object API released, Arc PR 25 shipped, and `arc.checks` accepting spec and rollout document rules, not only playbook checks (Decision 1). Git install (Arc PR 22) is for branches and dev builds only: Arc builds `dist/` in `prepare`, so a released Catalyst with a git dependency would clone and compile Arc on every user's `npm i -g` and `npx`, needing git and network on the install path that #303 fixed. A release that depends on Arc is blocked on the first Arc npm publish.

1. **Close drift before cut-over.** Diff each ported area against Arc `main` after normalizing imports; port Catalyst-only changes into Arc (separate Arc PRs, owned by the Arc lead; Decision 5). Known: three git actions (`check-run`, `label-merge`, `pr-list`); PRs #301, #302, #303, #304, #313, #314, #335 behavior (#302 touches `pr-get-action.ts` and `git/types.ts`); #312 as the `Config` gap above. Conformance fixtures Arc ships should pass against Catalyst's playbooks.
   - **Built-in playbook discovery.** Catalyst's 27 built-in playbooks (`src/resources/playbooks`) are found today by `builtInPlaybookDirs()` in `playbook-provider.ts`, relative to the engine module. Arc PR 30 makes it internal and `PlaybookCatalog` exposes only `load`, `actions`, `registerAction`, `registerLoader`. Catalyst must pick a mechanism: a `registerLoader` for its playbook folder, a `catalyst://` loader, or an Arc API request. `catalyst run <id>` and the dynamic CLI commands depend on it.
   - **Build pipeline.** These assume the engine lives here and must be removed or reworked, with the `devops-build` spec: `scripts/generate-action-registry.ts`, `generate-loader-catalog.ts`, `generate-provider-registry.ts`, `generate-playbook-schema.ts`, `validate-action-conventions.ts`, and the `scripts/build.ts` check for `dist/playbooks/registry/playbook-provider.js` plus the merge of resources into the compiled engine folder.
2. **Cut-over on a branch.** The extraction into Arc already happened (Arc #11), and port-back is a set of patches. In Catalyst, the change is deletions plus the host module.
3. **(after Arc refactor) Add the dependency** and a small host module, `src/arc/host.ts`, that builds one `Arc` per process:
   - `Arc.create({ hostPackage: '@xerilium/catalyst', protocols: { catalyst: <abs package root> }, logger, runsDir, providers? })`
   - registers Catalyst actions, if any remain, with `arc.playbooks.registerAction`
   - registers Catalyst's `src/check` rules into Arc's check registry, `arc.checks` (PR 25; Decision 1)
4. **(after Arc refactor) Switch imports** (below), delete the ported source and tests, run the suite.
5. **Drop Catalyst's copies of the specs** (below) and fix `dependencies:` lists and `@req` links that pointed at them.

### Import changes

| Today in Catalyst                                                                               | After                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new Engine(...)` in `src/cli`                                                                  | `Arc.create(options)` in the host module; `arc.run(...)` returns `PlaybookRun`; use `.result()`                                                                                                                                                                                                                                                                                                                                                     |
| `PlaybookProvider.getInstance()`                                                                | `arc.playbooks`                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `InputParameter`, `ExecutionOptions` (`src/cli`)                                                | Arc public types (`Playbook`, `PlaybookStep`, `ActionMetadata`); map `ExecutionOptions` to `ArcOptions`/run options and `InputParameter` to the playbook input type                                                                                                                                                                                                                                                                                 |
| `setHostPackage`, `catalyst-package.ts`                                                         | `ArcOptions.hostPackage`                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `catalyst://` resolver                                                                          | `ArcOptions.protocols`                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `LogManager`, `ConsoleLogger` from `@core/logging`                                              | Arc `Logger`/`ConsoleLogger`, passed as `ArcOptions.logger`                                                                                                                                                                                                                                                                                                                                                                                         |
| `createAIProvider`, `getMockProvider`                                                           | `arc.ai.get(name)`; `new MockAIProvider()` in `ArcOptions.providers` (tests)                                                                                                                                                                                                                                                                                                                                                                        |
| `scripts/` imports (`ActionMetadata`, `PlaybookActionDependencies`, runtime `PlaybookProvider`) | Arc public types, or drop with the generators                                                                                                                                                                                                                                                                                                                                                                                                       |
| Catalyst check registry (`src/check`)                                                           | Register Catalyst's spec and rollout document rules into `arc.checks` from the host module (Arc PR 25; Decision 1). Catalyst keeps the rules and commands; Arc owns the registry                                                                                                                                                                                                                                                                    |
| `CatalystError`                                                                                 | Import `CatalystError` from `@xerilium/arc` (a re-source, not a rename). Arc exports its own class (`src/core/errors.ts`), so once the engine throws it, `instanceof` checks at `src/cli/index.ts:300`, `src/cli/commands/run.ts:230` and `:298`, and `src/cli/utils/errors.ts:118` would fail on the Catalyst class and silently break `PlaybookNotFound` handling, exit codes, and error rendering. Catalyst-only subclasses extend the Arc class |

### Specs: delete, keep, decide

| Disposition          | Features                                                                                                                                                                                                                                                                                                 |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Delete (Arc owns)    | `playbook-definition`, `playbook-yaml`, `playbook-template-engine`, `playbook-engine`, `playbook-actions-ai`, `-controls`, `-data`, `-git`, `-io`, `-scripts`, `playbook-demo`, `ai-provider`, `ai-provider-claude`, `-copilot`, `-cursor`, `-gemini`, `-ollama`, `-openai`, `logging`                   |
| Keep (Catalyst owns) | `ai-plugin`, `req-traceability`, `cli-init`, `config-settings`, `context-storage`, workflow and context features, `pull-request-workflow`, `repo-labels`, `session-status`, `feedback-loop`, `devops-*`, `e2e-gate`, `init-*`, `agents`, `documentation`                                                 |
| Slim down            | `cli-engine`: keep the Catalyst command shell; drop engine behavior owned by Arc. `cli-check`: keep Catalyst's rules and commands; the registry moves to Arc (Decision 1). `blueprint.md`: remove deleted nodes; show Arc as an external dependency. `design-decisions.md`: keep Catalyst decisions only |
| Pending              | `error-handling` (pending a shared error layer from the Genesis effort, the planned cross-product error design; no public document yet); `github-provider` (stays in Catalyst, marked for porting; Decision 4)                                                                                           |

Before deletion, any Catalyst spec with a feature-specific FR under a deleted parent (for example `pull-request-workflow` citing `playbook-actions-git` FRs) must re-point or restate the requirement. Run `catalyst check`; the orphan-link rule finds them.

The affected set, so the cut-over estimate is honest:

- Kept specs with `dependencies:` on deleted features: `cli-engine`, `cli-init`, `init-agents`, `pull-request-workflow`.
- Kept specs that cite deleted FRs: `repo-labels`, `req-traceability` (`design-decisions.md`), `github-provider`.
- Kept code and tests with `@req` links to deleted FRs: `src/cli/commands/run.ts`, `src/ai/index.ts`, `src/ai/errors.ts`, `src/ai/types.ts`, `scripts/*`, and tests under `tests/unit/playbooks`, `tests/integration`, `tests/e2e`.
- Open question: how `catalyst check` resolves `@req` links to FRs that now live in Arc (an external-spec reference form, or restating the FRs in Catalyst).

Tests: delete tests for deleted features. Keep `tests/playbooks/features/*` (workflow playbook tests); they exercise Catalyst playbooks through Arc. Keep fixtures only if a kept test uses them.

### Risks

- Arc API drift while PR 30 is open and the object API is unimplemented. Mitigation: one host module is the only importer of Arc; everything else sees a small Catalyst-owned interface. A rename then costs one file.
- Behavior drift hidden by tests that move away. Mitigation: run Catalyst's playbook-level tests (`tests/playbooks/features`) against Arc before deleting engine tests.
- Messages-API path removal in Claude provider (PR 30 breaking change). Catalyst callers of `maxTokens` or `AIProviderUnavailable` need review.
- Install path. `arc://` and `catalyst://` resolution under global and `npx` installs (#303) must be re-verified.
- First publish gate: Arc not on npm yet. Until it is, use git install for branches and dev builds only; a release that depends on Arc waits for the first publish.

## Plan C: Planning against Arc PR 30

- Only the host module touches Arc. Catalyst code asks for `Arc`-shaped capabilities through a thin local type.
- Do not rename `CatalystError`, but do re-source it: import it from `@xerilium/arc` at cut-over (see the import table). A shared error layer from the Genesis effort stays pending.
- Keep `catalyst://`. Arc PR 30 (decision 18) accepts `arc://` and leaves `catalyst://` host-registered. Catalyst playbooks adopt `arc://` only after the Arc refactor (b) lands, since the scheme does not exist in Arc `main`.
- Plan A and Plan B step 1 (port-back) do not depend on Arc PRs 22-30 merging. Plan B steps 3-4 are marked "after Arc refactor" because they use the PR 30 object API; "Arc object API released" is a Plan B prerequisite.

## Decisions

Each decision below is "Decided by Xe CoS, pending Michael's review of this PR". Any can be reversed in review.

1. **`cli-check` ownership.** Decided by Xe CoS, pending Michael's review of this PR: Arc owns the check registry (engine layer, Arc PR 25); Catalyst registers its checks into it. Catalyst keeps its spec and document rules (`src/check`) and registers them through the host module. To confirm with Arc: `arc.checks` must accept spec and rollout document rules, not only playbook checks.
2. **Compiled output location.** Decided by Xe CoS, pending Michael's review of this PR: the `dist/` build output is a separate change, after the ESM move.
3. **Node floor.** Decided by Xe CoS, pending Michael's review of this PR: Node 22.12+ minimum, for `require(esm)` support. Add `engines.node >=22.12` to Catalyst (it declares none today; CI pins `NODE_VERSION: '22'`) and ask Arc to match: Arc's `package.json` says `>=22` and only its README says 22.12+, and on 22.0-22.11 `require(esm)` needs a flag.
4. **`github-provider`.** Decided by Xe CoS, pending Michael's review of this PR: keep the spec in Catalyst until Arc ports it; marked for porting.
5. **Port-back and `error-handling`.** Decided by Xe CoS, pending Michael's review of this PR: the Arc lead owns porting Catalyst-only fixes back into Arc. `error-handling` waits for the Genesis error layer (see Specs table).

## Order of work

The order is a preference (smaller diffs, one migration at a time), not a dependency; steps 4-7 of Plan A do not block adoption.

1. Plan A steps 1-3 (Vitest)
2. Plan B step 1 (port-back), in parallel
3. Plan A steps 4-7 (ESM)
4. Plan B steps 2-5 after the Arc object API lands

When Michael confirms the decisions, fold the outcomes into the affected specs and delete this note. This note is a committed exploration record, not a dispatchable rollout (`/catalyst:rollout` needs a gitignored `rollout-{id}.md` with `- [ ]` tasks). Once decisions land, convert "Order of work" into `.xe/rollouts/rollout-arc-adoption.md` and delete this note.
