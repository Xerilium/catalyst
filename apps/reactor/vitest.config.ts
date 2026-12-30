import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: { dedupe: ['react', 'react-dom', '@fluentui/react-components', '@fluentui/react-icons'] },
  test: { environment: 'node', setupFiles: ['./tests/setup-home.ts'], css: false, /* Many tests start real processes and write real files, so a busy machine needs longer than the 5 s default. */ testTimeout: 30_000, hookTimeout: 30_000, server: { deps: { inline: [/@xerilium\/genesis-/, /genesis\.worktrees/] } } },
});
