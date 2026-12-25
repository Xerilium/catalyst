import { defineConfig } from 'vitest/config';

/** Genesis is linked from its own checkout, so one copy of React and Fluent UI must serve both trees. */
export const ONE_COPY = ['react', 'react-dom', '@fluentui/react-components', '@fluentui/react-icons'];

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: { dedupe: ONE_COPY },
  test: { exclude: ['**/node_modules/**', 'tests/geometry.browser.test.ts'], environment: 'jsdom', testTimeout: 30000, setupFiles: ['./tests/setup.ts'], css: false, server: { deps: { inline: [/@xerilium\/genesis-/, /genesis\.worktrees/] } } },
});
