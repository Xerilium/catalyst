// @vitest-environment node
/**
 * Where every popover, menu, flyout, hover card, tooltip, and dropdown opens, measured in a real browser (jsdom has no geometry).
 * It drives the mock web shell named by `REACTOR_GEOMETRY_URL` (the address with its `?k=` key; run `scripts/geometry.sh` to start one)
 * and, for each surface at a narrow and a wide window, asserts that its box sits within 8 px of its control, inside the window, and is not clipped.
 * The pane header and strip cannot show in the web shell; their layer is asserted in `paneDock.test.tsx` (`FR:reactor/app/pane.layer.header`).
 * @req FR:reactor/app/pane.layer.header
 */
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Locator, type Page } from 'playwright-core';

const URL_ = process.env.REACTOR_GEOMETRY_URL;
const CHROME = process.env.REACTOR_CHROME ?? [join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')].flatMap((d) => (existsSync(d) ? [d] : [])).map((d) => {
  const dirs = readdirSync(d).filter((x: string) => x.startsWith('chromium-')).sort().reverse();
  return dirs.map((x: string) => join(d, x, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')).find(existsSync);
}).find(Boolean);
const run = URL_ && CHROME ? describe : describe.skip;

const POP = '.fui-MenuPopover, .fui-PopoverSurface, .fui-Tooltip__content, [role=listbox], .rx-fly, .rx-flyp, .rx-rfpop, .rx-balloon, .rx-npop, .rx-chat .rx-slash, .fui-InfoLabel__info';
interface Box { l: number; t: number; r: number; b: number }
/** `from` is the box the surface hangs off when that is not its trigger (a flyout hangs off the rail); `arrow` adds the 4 px of an arrowed surface. */
interface Surface { name: string; kind: 'anchored' | 'panel'; open: (p: Page) => Promise<Locator>; from?: (p: Page) => Locator; arrow?: boolean; /** The rail, the chat, and Settings open from the rail, which a window under 900 px hides. */ wide?: boolean; /** Extra gap the surface may keep, such as the padding of a composer. */ slack?: number }

const SURFACES: Surface[] = [
  { name: 'row action menu', kind: 'anchored', open: async (p) => { const l = p.locator('.rx-row .rx-act').first(); await l.click(); return l; } },
  { name: 'refresh menu', kind: 'anchored', open: async (p) => { const l = p.locator('.rx-split2 .rx-cbm').first(); await l.click(); return l; } },
  { name: 'rail tile tooltip', kind: 'anchored', wide: true, arrow: true, open: async (p) => { const l = p.locator('.rx-rail [data-tile]').first(); await l.hover(); return l; } },
  { name: 'collection repo flyout', kind: 'anchored', wide: true, from: (p) => p.locator('.rx-rail'), open: async (p) => { const w = p.locator('.rx-cw').first(); await w.hover(); const l = w.locator('.rx-fb'); await l.click(); return l; } },
  { name: 'sweep flyout', kind: 'anchored', wide: true, from: (p) => p.locator('.rx-rail'), open: async (p) => { const l = p.locator('.rx-rail [data-tile]').filter({ hasText: 'Sweep' }).first(); await l.click(); return l; } },
  { name: 'agent hover card', kind: 'anchored', arrow: true, open: async (p) => { await p.locator('[data-testid=focus-start]').first().click(); const go = p.getByRole('button', { name: /^Start focus/ }); if (await go.count()) await go.click(); await p.waitForTimeout(800); const l = p.locator('.rx-agentchip').first(); await l.hover(); return l; } },
  { name: 'settings info tip', kind: 'anchored', wide: true, arrow: true, open: async (p) => { await p.getByRole('button', { name: 'Settings' }).first().click(); await p.waitForTimeout(1000); const l = p.locator('.rx-infob:visible').first(); await l.hover(); return l; } },
  { name: 'Tori chat menu', kind: 'anchored', wide: true, open: async (p) => { await p.locator('[data-chat-toggle]').first().click(); await p.waitForTimeout(800); const l = p.locator('.rx-chat button[aria-haspopup]').first(); await l.click(); return l; } },
  { name: 'notifications popover', kind: 'anchored', open: async (p) => { const l = p.locator('.rx-bell').first(); await l.click(); return l; } },
  { name: 'chat add menu', kind: 'anchored', wide: true, open: async (p) => { await p.locator('[data-chat-toggle]').first().click(); await p.waitForTimeout(800); const l = p.locator('.rx-chat button[aria-label="Add"]').first(); await l.click(); return l; } },
  { name: 'chat slash list', kind: 'anchored', wide: true, slack: 8, open: async (p) => { await p.locator('[data-chat-toggle]').first().click(); await p.waitForTimeout(800); const l = p.locator('.rx-chat textarea').first(); await l.click(); await l.fill('/'); return l; } },
];

const box = async (p: Page, sel: string): Promise<Box | null> => p.evaluate((s) => { const el = [...document.querySelectorAll(s)].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).pop(); if (!el) return null; const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; }, sel);
const gap = (a: Box, p: Box) => Math.max(0, a.l - p.r, p.l - a.r, a.t - p.b, p.t - a.b);

run('where surfaces open', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch({ executablePath: CHROME! }); });
  afterAll(async () => { await browser?.close(); });
  for (const size of [{ w: 600, h: 700 }, { w: 1200, h: 800 }]) {
    for (const s of SURFACES.filter((x) => (size.w < 900 ? !x.wide : true))) {
      it(`${s.name} at ${size.w} px opens within 8 px of its control, inside the window, unclipped`, async () => {
        const page = await browser.newPage({ viewport: { width: size.w, height: size.h } });
        try {
          await page.goto(URL_!); await page.waitForTimeout(2500);
          if (await page.locator('[data-testid=focus-leave]').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(500); }
          const control = await s.open(page);
          await page.waitForTimeout(700);
          const pop = await box(page, POP);
          const bb = await (s.from?.(page) ?? control).boundingBox();
          const anchor = bb ? { l: bb.x, t: bb.y, r: bb.x + bb.width, b: bb.y + bb.height } : null;
          await page.screenshot({ path: join(process.env.REACTOR_GEOMETRY_OUT ?? '/tmp', `geometry-${s.name.replace(/\W+/g, '-')}-${size.w}.png`) });
          expect(pop, `${s.name} did not open`).not.toBeNull();
          expect(anchor, `${s.name} has no control`).not.toBeNull();
          expect(pop!.l).toBeGreaterThanOrEqual(-1); expect(pop!.t).toBeGreaterThanOrEqual(-1);
          expect(pop!.r).toBeLessThanOrEqual(size.w + 1); expect(pop!.b).toBeLessThanOrEqual(size.h + 1);
          expect(gap(anchor!, pop!), `${s.name} is far from its control`).toBeLessThanOrEqual(8 + (s.arrow ? 4 : 0) + (s.slack ?? 0));
          const hit = await page.evaluate((s2) => { const el = [...document.querySelectorAll(s2)].filter((e) => e.getBoundingClientRect().width > 0).pop()!; const r = el.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 20)); return !!at && el.contains(at); }, POP);
          expect(hit, `${s.name} is covered or clipped`).toBe(true);
        } finally { await page.close(); }
      }, 60000);
    }
  }
});

// @req FR:reactor/sweep-driver/gauge.popover.order
run('sweep flyout layout', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch({ executablePath: CHROME! }); });
  afterAll(async () => { await browser?.close(); });
  for (const w of [600, 1200]) {
    it(`orders the sections and ends every count and the Servers chevron on one right edge at ${w} px`, async () => {
      const page = await browser.newPage({ viewport: { width: w, height: 900 } });
      try {
        await page.goto(URL_!); await page.waitForTimeout(2500);
        if (await page.locator('[data-testid=focus-leave]').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(500); }
        await page.locator('.rx-capb:visible').first().click();
        await page.waitForTimeout(900);
        const out = await page.evaluate(() => {
          const names = [...document.querySelectorAll('.rx-sesb[aria-label]')].map((s) => s.getAttribute('aria-label')!);
          const chev = [...document.querySelectorAll('.rx-srvc svg')].map((e) => e.getBoundingClientRect().right);
          const count = [...document.querySelectorAll('.rx-sesh > .rx-m')].map((e) => e.getBoundingClientRect().right);
          return { names, chev, count };
        });
        const want = ['Checking PRs', 'Local sessions', 'Cloud sessions', 'Servers', 'Queue'];
        const have = out.names.filter((n) => want.includes(n));
        expect(have, 'sections out of order').toEqual(want.filter((n) => have.includes(n)));
        expect(out.names, 'the mock must show Servers').toContain('Servers');
        expect(out.chev.length).toBeGreaterThanOrEqual(2);
        for (const c of out.chev) for (const n of out.count) expect(Math.abs(c - n), 'chevron and counts share one right edge').toBeLessThanOrEqual(1);
      } finally { await page.close(); }
    }, 60000);
  }
});

// @req FR:reactor/board-page/nav.overflow
// @req FR:reactor/board-page/nav.overflow.tight
run('rail at short heights', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch({ executablePath: CHROME! }); });
  afterAll(async () => { await browser?.close(); });
  for (const h of [500, 600, 700, 900]) {
    it(`keeps the system items visible and scrolls only the milestones at ${h} px tall`, async () => {
      const page = await browser.newPage({ viewport: { width: 1200, height: h } });
      try {
        await page.goto(URL_!); await page.waitForTimeout(2500);
        if (await page.locator('[data-testid=focus-leave]').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(500); }
        await page.waitForTimeout(600);
        const m = await page.evaluate(() => {
          const rail = document.querySelector('.rx-rail') as HTMLElement;
          const sys = document.querySelector('.rx-rsys') as HTMLElement;
          const ms = document.querySelector('.rx-rms') as HTMLElement;
          const tiles = [...sys.querySelectorAll('[data-tile], button')].filter((e) => (e as HTMLElement).offsetHeight > 0);
          return {
            sysBottom: Math.max(...tiles.map((e) => e.getBoundingClientRect().bottom)), sysTop: sys.getBoundingClientRect().top, msBottom: ms.getBoundingClientRect().bottom,
            railScrolls: rail.scrollHeight > rail.clientHeight + 1, msH: ms.clientHeight, row: (ms.querySelector('[data-tile]') as HTMLElement | null)?.offsetHeight ?? 36,
            pinned: !!document.querySelector('.rx-rail [data-tile][aria-label^="Pinned"]'), latest: !!document.querySelector('.rx-rail [data-tile][aria-label^="Latest"]'),
          };
        });
        expect(m.sysBottom, 'a system item is clipped').toBeLessThanOrEqual(h + 1);
        expect(m.msBottom, 'the milestones run under the system items').toBeLessThanOrEqual(m.sysTop + 1);
        expect(m.railScrolls, 'the rail scrolls as a whole').toBe(false);
        if (m.msH < 3 * m.row) { expect(m.pinned || m.latest, 'Pinned and Latest must hide when fewer than 3 rows fit').toBe(false); }
        if (h >= 900) { expect(m.pinned).toBe(true); expect(m.latest).toBe(true); }
      } finally { await page.close(); }
    }, 60000);
  }
});
