import { defineConfig } from 'vite';

/** Genesis is linked from its own checkout, so one copy of React and Fluent UI must serve both trees. */
const ONE_COPY = ['react', 'react-dom', '@fluentui/react-components', '@fluentui/react-icons'];

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: { dedupe: ONE_COPY },
  build: { outDir: 'dist/renderer', emptyOutDir: true },
});
