import { defineConfig } from 'vitest/config';

/** The browser geometry harness: real Chrome, no jsdom. @req FR:reactor/app/pane.layer.header */
export default defineConfig({ test: { environment: 'node', include: ['tests/geometry.browser.test.ts'], testTimeout: 60000, hookTimeout: 180000 } });
