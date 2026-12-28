// @vitest-environment node
/**
 * How the chat feed scrolls, in a real browser with real wheel input (jsdom has no layout). It serves `tests/scroll` with Vite and needs no running app.
 * It skips with no Chrome for Testing in the Playwright cache and no `REACTOR_CHROME`.
 * @req FR:reactor/chat/read.stick
 * @req FR:reactor/chat/read.pin
 */
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type ViteDevServer } from 'vite';
import { chromium, type Browser, type Page } from 'playwright-core';
import { CHROME } from './chrome';

const run = CHROME ? describe : describe.skip;

run('the chat feed under a slow trackpad scroll', () => {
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
    base = `${server.resolvedUrls!.local[0]}tests/scroll/index.html`;
    browser = await chromium.launch({ executablePath: CHROME! });
  });
  afterAll(async () => { await browser?.close(); await server?.close(); });

  const open = async (kind: string): Promise<Page> => {
    const page = await browser.newPage({ viewport: { width: 520, height: 600 } });
    await page.goto(`${base}?kind=${kind}`);
    await page.locator('.rx-chatlog article').last().waitFor();
    if (kind === 'step' || kind === 'failed') await page.locator('button.rx-step').click();
    await page.waitForTimeout(200);
    return page;
  };
  const feed = (page: Page) => page.evaluate(() => { const el = document.querySelector('.rx-chatlog')!; return { top: el.scrollTop, fromEnd: el.scrollHeight - el.scrollTop - el.clientHeight }; });
  /** Where the top of the long row sits under the top of the feed. */
  const longTop = (page: Page) => page.evaluate(() => document.querySelector('article[aria-posinset="13"]')!.getBoundingClientRect().top - document.querySelector('.rx-chatlog')!.getBoundingClientRect().top);
  /** A trackpad sends many small steps, one each frame. */
  const swipe = async (page: Page, dy: number, steps: number) => {
    await page.mouse.move(260, 100);
    for (let i = 0; i < steps; i += 1) { await page.mouse.wheel(0, dy); await page.waitForTimeout(16); }
    await page.waitForTimeout(200);
  };
  const ticking = (page: Page) => page.evaluate(() => { const w = window as unknown as { tick: () => void; timer: number }; w.timer = window.setInterval(() => w.tick(), 10); });

  for (const kind of ['agent', 'owner', 'step', 'failed']) {
    for (const live of [false, true]) {
      // @req FR:reactor/chat/read.stick
      it(`leaves the bottom and reaches the top of a long ${kind} row ${live ? 'while a reply streams' : 'when idle'}`, async () => {
        const page = await open(kind);
        if (live) await ticking(page);
        // An expanded row does not sit at the bottom: it keeps its top, and its output box scrolls before the feed does.
        await swipe(page, 4000, 3);
        await swipe(page, -8, 12);
        expect((await feed(page)).fromEnd).toBeGreaterThan(60);
        await swipe(page, -400, 80);
        expect(await longTop(page)).toBeGreaterThanOrEqual(0);
        await page.close();
      });
    }
  }

  // @req FR:reactor/chat/read.command
  // @req FR:reactor/chat/read.stick
  it('scrolls to the top of a long command with its sections open while a reply streams', async () => {
    const page = await open('command');
    await page.getByRole('button', { name: 'Details' }).click();
    for (const name of ['Instructions', 'Allowed']) await page.getByRole('button', { name }).click();
    await ticking(page);
    await swipe(page, 4000, 3);
    await swipe(page, -8, 12);
    expect((await feed(page)).fromEnd).toBeGreaterThan(60);
    await swipe(page, -400, 80);
    expect((await feed(page)).top).toBe(0);
    await page.close();
  });

  // @req FR:reactor/chat/read.stick
  it('never jumps while the owner scrolls up through rows that were not drawn yet', async () => {
    const page = await open('history');
    await page.mouse.move(260, 100);
    /** The row in the middle of the feed, and where it is. */
    const mark = () => page.evaluate(() => { const b = document.querySelector('.rx-chatlog')!.getBoundingClientRect(); const a = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)!.closest('article, .rx-dateline') as HTMLElement | null; (window as unknown as { marked: HTMLElement | null }).marked = a; return a?.getBoundingClientRect().top; });
    const moved = () => page.evaluate(() => (window as unknown as { marked: HTMLElement | null }).marked?.getBoundingClientRect().top);
    let worst = 0;
    for (let i = 0; i < 300; i += 1) {
      const before = await mark();
      await page.mouse.wheel(0, -40);
      await page.waitForTimeout(30);
      const after = await moved();
      if (before !== undefined && after !== undefined) worst = Math.max(worst, Math.abs(after - before - 40));
      if ((await feed(page)).top === 0) break;
    }
    expect((await feed(page)).top).toBe(0);
    expect(worst).toBeLessThan(45);
    await page.close();
  });

  // @req FR:reactor/chat/read.stick
  it('follows again after the owner scrolls back to the bottom', async () => {
    const page = await open('agent');
    await swipe(page, -8, 12);
    await swipe(page, 100, 20);
    await ticking(page);
    await page.waitForTimeout(400);
    expect((await feed(page)).fromEnd).toBeLessThan(2);
    await page.close();
  });
});
