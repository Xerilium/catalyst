// @vitest-environment node
/**
 * No item of a board row overlaps another or is cut off, at any width, in a real browser (jsdom has no layout). It serves `tests/rowfit` with Vite and needs no running app.
 * It skips with no Chrome for Testing in the Playwright cache and no `REACTOR_CHROME`.
 * @req FR:reactor/board-page/look.rows.fit
 */
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type ViteDevServer } from 'vite';
import { chromium, type Browser } from 'playwright-core';
import { CHROME } from './chrome';

const run = CHROME ? describe : describe.skip;

run('the items of a board row', () => {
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
    base = `${server.resolvedUrls!.local[0]}tests/rowfit/index.html`;
    browser = await chromium.launch({ executablePath: CHROME! });
  });
  afterAll(async () => { await browser?.close(); await server?.close(); });

  it.each([360, 420, 520, 640, 760, 900, 1000, 1200, 1600])('neither overlap nor clip at %s px', async (width) => {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    try {
      await page.goto(base);
      await page.locator('.rx-row').first().waitFor();
      await page.waitForTimeout(500);
      const out = await page.evaluate(() => {
        const bad: string[] = [];
        let seen = 0;
        for (const row of document.querySelectorAll('.rx-row')) {
          const n = row.getAttribute('data-key');
          const items = [...row.querySelectorAll('.rx-rl [data-cell=number] a, .rx-rl [data-cell=feature], .rx-rl [data-cell=subject], .rx-rl [data-cell=extras] > *, .rx-rl [data-cell=milestone] > *, .rx-rl [data-cell=lines], .rx-rl [data-cell=action] > *')]
            .map((el) => ({ el, r: el.getBoundingClientRect(), name: (el.textContent || el.getAttribute('aria-label') || el.className).toString().slice(0, 30) })).filter((x) => x.r.width > 0 && x.r.height > 0);
          seen += items.length;
          const box = row.getBoundingClientRect();
          // An item on a line of the extras that is cut off whole has dropped: it does not show.
          const dropped = (el: Element, r: DOMRect) => { const x = el.closest('[data-cell=extras]'); return !!x && x !== el && r.top >= x.getBoundingClientRect().bottom + 2; };
          for (const x of items.splice(0, items.length)) if (!dropped(x.el, x.r)) items.push(x);
          for (const must of row.querySelectorAll('.rx-qreason, .rx-answer')) if (!items.some((x) => x.el === must)) bad.push(`${n}: "${must.textContent}" dropped`);
          const title = row.querySelector('[data-cell=subject]')!.getBoundingClientRect();
          if (title.width < 60) bad.push(`${n}: the title has only ${Math.round(title.width)}px`);
          for (const [i, a] of items.entries()) {
            // The visible box of an item is what every clipping parent leaves of it.
            for (let p = a.el.parentElement; p && p !== row.parentElement; p = p.parentElement) {
              if (getComputedStyle(p).overflowX === 'visible') continue;
              const c = p.getBoundingClientRect();
              if (a.r.left < c.left - 0.5 || a.r.right > c.right + 0.5) bad.push(`${n}: "${a.name}" is cut by ${p.getAttribute('data-cell') ?? p.className}`);
            }
            if (a.r.left < box.left - 0.5 || a.r.right > box.right + 0.5) bad.push(`${n}: "${a.name}" leaves the row`);
            // An item with no ellipsis of its own must show all its words.
            const s = getComputedStyle(a.el);
            if (a.el.scrollWidth > a.el.clientWidth + 1 && s.overflowX !== 'visible' && s.textOverflow !== 'ellipsis' && !a.el.querySelector('.rx-ms, .rx-ell') && a.el.clientWidth > 0 && !a.el.matches('button')) bad.push(`${n}: "${a.name}" cuts its text with no ellipsis`);
            for (const b of items.slice(i + 1)) {
              const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
              if (x > 0.5 && y > 0.5) bad.push(`${n}: "${a.name}" overlaps "${b.name}"`);
            }
          }
        }
        return { bad, seen, keys: [...document.querySelectorAll('.rx-row')].map((r) => r.getAttribute('data-key')!.split('#')[1]) };
      });
      expect(out.keys, 'every kind of row draws').toEqual(expect.arrayContaining(['36', '37', '39', '40', '41', '42']));
      expect(out.seen).toBeGreaterThan(30);
      expect(out.bad).toEqual([]);
    } finally { await page.close(); }
  }, 60000);
});
