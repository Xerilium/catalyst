# Design Decisions: DevOps Build

## Generated catalogs are static imports with getter entries

**Decision**: The playbook provider imports the action and loader catalogs statically. Catalog entries are getters. The build writes empty catalogs before it generates them.

**Date**: 2027-01-01

**Why**: ES modules have no synchronous lazy load that works for both compiled output and TypeScript tests. The catalogs and the provider import each other, and a getter reads a class only after its module loads. A base class must never import the provider; `tests/unit/playbooks/registry-cycle.test.ts` fails if one does.

**Rejected**:

- **`createRequire` on the catalog**: needs Node 20.19 or 22.12, and skips the test runner's TypeScript loader.
- **Inject catalogs from each entry point**: a new entry point that forgets gets an empty catalog with no error.

**Evidence**:

- `Class extends value undefined` from `src/playbooks/types/index.ts` re-exporting the provider

## Type-check tests with the compiler

**Decision**: `type-check` also runs `tsc -p tsconfig.test.json`.

**Date**: 2027-01-01

**Why**: ts-jest type-checked each test file. Vitest strips types and checks nothing.

**Rejected**:

- **No test type-check**: test type errors would reach main.
- **Vitest `typecheck` mode**: runs only `*.test-d.ts` files.

**Evidence**:

- [Vitest type testing](https://vitest.dev/guide/testing-types)
