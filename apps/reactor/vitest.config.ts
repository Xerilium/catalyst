import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: { dedupe: ['react', 'react-dom', '@fluentui/react-components', '@fluentui/react-icons'] },
  test: { environment: 'node', css: false, server: { deps: { inline: [/@xerilium\/genesis-/, /genesis\.worktrees/] } } },
});
