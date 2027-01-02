import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { configDefaults, defineConfig } from 'vitest/config';
import type { Plugin } from 'vitest/config';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, 'src') + path.sep;

/**
 * tsc emits `.js` beside each source in `src/`, and sources import each other as
 * `./foo.js`. Load the `.ts` source, never the stale compiled sibling.
 */
const preferTypeScript: Plugin = {
  name: 'prefer-typescript-source',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!source.endsWith('.js')) {
      return null;
    }
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
    const file = resolved?.id.replace(/\.js$/, '.ts');
    return file && file !== resolved?.id && file.startsWith(src) && fs.existsSync(file) ? file : resolved;
  },
};

export default defineConfig({
  plugins: [preferTypeScript],
  resolve: {
    alias: ['ai', 'core', 'playbooks', 'resources', 'traceability']
      .map((name) => ({ find: new RegExp(`^@${name}/`), replacement: `${src}${name}/` }))
      .concat({ find: /^@\//, replacement: src }),
  },
  server: {
    // Ephemeral run state and rollout files must not trigger re-runs
    watch: { ignored: ['**/.xe/runs/**', '**/.xe/rollouts/**'] },
  },
  test: {
    environment: 'node', // A CLI tool, not DOM-based
    globals: true,
    setupFiles: ['tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}', 'src/**/__tests__/**/*.test.ts'],
    // Fixture test files are example code for testing the scanner, not actual tests
    exclude: [...configDefaults.exclude, 'tests/fixtures/**'],
    // Tests keep mock call history until they clear it themselves
    clearMocks: false,
    // The shared self-hosted CI runner runs the whole suite in parallel; tests that
    // spawn the CLI or real shells run ~10x slower there than locally.
    testTimeout: 30000,
    hookTimeout: 30000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.d.ts', 'src/**/*.stories.{ts,tsx}'],
      thresholds: { branches: 80, functions: 80, lines: 80, statements: 80 },
    },
  },
});
