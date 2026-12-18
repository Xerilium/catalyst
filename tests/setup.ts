// Jest setup file for template validation tests

// Disable colors for deterministic test output. Picocolors caches
// isColorSupported at module load, so this must happen before any test
// file imports picocolors (transitively or directly).
process.env.NO_COLOR = '1';
delete process.env.FORCE_COLOR;

// The CI runner exports the real pull request event. `catalyst check` reads the
// pull request title and draft state from it, so a test that runs `check` would
// lint the live PR instead of its own fixture. Tests pass `eventPath` explicitly.
delete process.env.GITHUB_EVENT_PATH;
