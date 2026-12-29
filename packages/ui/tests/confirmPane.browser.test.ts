// @vitest-environment node
/**
 * Where a confirm opens for a command above the pane, in a real browser (jsdom has no layout). It serves `tests/rowfit` with a fake pane.
 * It skips with no Chrome for Testing in the Playwright cache and no `REACTOR_CHROME`.
 * @req FR:reactor/board-page/ui.confirm
 */
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type ViteDevServer } from 'vite';
import { chromium, type Browser } from 'playwright-core';
import { CHROME } from './chrome';

const run = CHROME ? describe : describe.skip;

run('a confirm of a command above the pane', () => {
  let server: ViteDevServer;
  let browser: Browser;
  let base = '';
  beforeAll(async () => {
    server = await createServer({
      root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, logLevel: 'error', esbuild: { jsx: 'automatic' },
      resolve: { dedupe: ['react', 'react-dom', '@fluentui/react-components', '@fluentui/react-icons'] },
      server: { port: 0, fs: { strict: false }, hmr: false },
    });
    await server.listen();
    base = `${server.resolvedUrls!.local[0]}tests/rowfit/index.html?pane`;
    browser = await chromium.launch({ executablePath: CHROME! });
  });
  afterAll(async () => { await browser?.close(); await server?.close(); });

  it.each([1200, 1600])('opens below its command, over the pane, at %s px', async (width) => {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    try {
      await page.goto(base);
      const approve = page.locator('.rx-dock .rx-tb').getByRole('button', { name: 'Approve', exact: true });
      await approve.click();
      const pop = page.locator('.rx-confirm');
      await pop.waitFor();
      await page.waitForTimeout(400);
      const [a, p, slot] = await Promise.all([approve.boundingBox(), pop.boundingBox(), page.locator('.rx-slot').boundingBox()]);
      const x = a!.x + a!.width / 2;
      expect(p!.y - (a!.y + a!.height), 'directly below the command').toBeGreaterThanOrEqual(0);
      expect(p!.y - (a!.y + a!.height), 'directly below the command').toBeLessThan(16);
      expect(p!.x, 'under the command').toBeLessThanOrEqual(x);
      expect(p!.x + p!.width, 'under the command').toBeGreaterThanOrEqual(x);
      expect(p!.x + p!.width).toBeLessThanOrEqual(width);
      expect(p!.y + p!.height, 'over the pane').toBeGreaterThan(slot!.y);
      expect(p!.x + p!.width, 'over the pane').toBeGreaterThan(slot!.x);
      expect(await page.locator('[data-testid=layer-pane-root] .rx-confirm').count()).toBe(1);
      expect(await page.locator('.rx-confirm > div:not([class*="rx-"])').count(), 'a pointer').toBeGreaterThan(0);
      const covers = () => page.evaluate(() => (window as unknown as { commands: { type: string; on?: boolean }[] }).commands.filter((c) => c.type === 'cover').map((c) => c.on));
      expect(await covers()).toEqual([true]);
      await page.keyboard.press('Escape');
      await expect.poll(covers).toEqual([true, false]);
    } finally { await page.close(); }
  }, 60000);
});
