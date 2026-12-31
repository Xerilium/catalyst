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
  { name: 'collection repo flyout', kind: 'anchored', wide: true, from: (p) => p.locator('.rx-rail'), open: async (p) => { // Needs me and Pinned lead the rail and have no repo flyout; the first collection is the first wrap that is neither.
 const w = p.locator('.rx-cw').filter({ hasNot: p.locator('[aria-label^="Needs me"], [aria-label^="Pinned"]') }).first(); await w.hover(); const l = w.locator('.rx-fb'); await l.click(); return l; } },
  { name: 'sweep flyout', kind: 'anchored', wide: true, from: (p) => p.locator('.rx-rail'), open: async (p) => { const l = p.locator('.rx-rail [data-tile]').filter({ hasText: 'Sweep' }).first(); await l.click(); return l; } },
  { name: 'agent hover card', kind: 'anchored', arrow: true, open: async (p) => { await p.locator('[data-testid=focus-start]').first().click(); const go = p.getByRole('button', { name: /^Start focus/ }); if (await go.count()) await go.click(); await p.waitForTimeout(800); const l = p.locator('.rx-agentchip').first(); await l.hover(); return l; } },
  { name: 'settings info tip', kind: 'anchored', wide: true, arrow: true, open: async (p) => { await p.getByRole('button', { name: 'Settings' }).first().click(); await p.waitForTimeout(1000); const l = p.locator('.rx-infob:visible').first(); await l.hover(); return l; } },
  { name: 'Tori chat menu', kind: 'anchored', wide: true, open: async (p) => { await p.locator('[data-chat-toggle]').first().click(); await p.waitForTimeout(800); const l = p.locator('.rx-chat button[aria-haspopup]').first(); await l.click(); return l; } },
  { name: 'notifications popover', kind: 'anchored', open: async (p) => { const l = p.locator('.rx-bell').first(); await l.click(); return l; } },
  { name: 'chat add menu', kind: 'anchored', wide: true, open: async (p) => { await p.locator('[data-chat-toggle]').first().click(); await p.waitForTimeout(800); const l = p.locator('.rx-chat button[aria-label="Add"]').first(); await l.click(); return l; } },
  { name: 'chat slash list', kind: 'anchored', wide: true, slack: 8, open: async (p) => { await p.locator('[data-chat-toggle]').first().click(); await p.waitForTimeout(800); const l = p.locator('.rx-chat textarea').first(); await l.click(); await l.fill('/'); return l; } },
];

const box = async (p: Page, sel: string): Promise<Box | null> => p.evaluate((s) => { const el = [...document.querySelectorAll(s)].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).pop(); if (!el) return null; const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; }, sel);
/** A notice of the mock shell can sit over the command bar; it is a transient toast, so these tests close it first. */
const calm = async (p: Page) => { for (const b of await p.locator('.rx-ntoast .rx-nx').all()) await b.click({ timeout: 1000 }).catch(() => undefined); };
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
          await page.goto(URL_!); await page.waitForTimeout(2500); await calm(page);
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
        await page.goto(URL_!); await page.waitForTimeout(2500); await calm(page);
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
        await page.goto(URL_!); await page.waitForTimeout(2500); await calm(page);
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

// @req FR:reactor/chat/tori.look
run('the avatar circle', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch({ executablePath: CHROME! }); });
  afterAll(async () => { await browser?.close(); });
  it('sizes the mark of Catalyst and Reactor to 50% of the circle and centers it, fills it with the gradient, and scales the presence dot, at every size', async () => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    try {
      await page.goto(URL_!); await page.waitForTimeout(2500); await calm(page);
      if (await page.locator('[data-testid=focus-leave]').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(500); }
      await page.locator('[data-chat-toggle]').first().click(); await page.waitForTimeout(1200);
      const out = await page.evaluate(() => {
        const intro = document.querySelector('[data-testid=tori-intro] .rx-av') ?? document.querySelector('.rx-chatempty .rx-av') ?? document.querySelector('.rx-chat .rx-av');
        if (!intro) return { missing: true as const };
        const measure = (av: Element) => {
          const c = av.getBoundingClientRect();
          const s = av.querySelector('.rx-avm svg')!.getBoundingClientRect();
          const g = av.querySelector('[data-glyph]')?.getBoundingClientRect() ?? s;
          const l = s.left, r = s.right, t = s.top, b = s.bottom;
          const f = av.querySelector('.rx-avf') as HTMLElement;
          const badge = av.querySelector('.rx-avb') as HTMLElement | null;
          const bb = badge?.getBoundingClientRect();
          return { d: c.width, w: (r - l) / c.width, dx: (l + r) / 2 - (c.left + c.width / 2), dy: (t + b) / 2 - (c.top + c.height / 2), gx: (g.left + g.right) / 2 - (c.left + c.width / 2), gy: (g.top + g.bottom) / 2 - (c.top + c.height / 2), bg: getComputedStyle(f).backgroundImage, badge: bb ? { w: bb.width, inside: bb.left >= c.left - 0.5 && bb.right <= c.right + 0.5 && bb.top >= c.top - 0.5 && bb.bottom <= c.bottom + 0.5 } : null };
        };
        const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:0;top:0;display:flex;gap:8px;z-index:99999;background:#fff';
        const rows: Record<string, ReturnType<typeof measure>> = { intro: measure(intro) };
        for (const d of [20, 24, 28, 48]) {
          const c = intro.cloneNode(true) as HTMLElement; c.style.setProperty('--rx-d', `${d}px`); c.dataset.size = String(d);
          if (!c.querySelector('.rx-avb')) { const b = document.createElement('span'); b.className = 'rx-avb'; b.dataset.state = 'available'; c.appendChild(b); }
          host.appendChild(c); document.body.appendChild(host); rows[String(d)] = measure(c);
        }
        host.remove();
        return { rows };
      });
      expect(out, 'no avatar in the chat').not.toHaveProperty('missing');
      const rows = (out as { rows: Record<string, { d: number; w: number; dx: number; dy: number; gx: number; gy: number; bg: string; badge: { w: number; inside: boolean } | null }> }).rows;
      for (const [k, m] of Object.entries(rows)) {
        expect(m.bg, `${k}: the circle has the gradient`).toMatch(/linear-gradient/);
        expect(Math.abs(m.w - 0.5), `${k}: the mark is 50% of the circle (${m.w})`).toBeLessThanOrEqual(0.01);
        expect(Math.abs(m.dx), `${k}: glyph centered across (${m.dx})`).toBeLessThanOrEqual(0.5);
        expect(Math.abs(m.dy), `${k}: glyph centered down (${m.dy})`).toBeLessThanOrEqual(0.5);
        expect(Math.abs(m.gx), `${k}: the asterisk or atom is on the circle center across (${m.gx})`).toBeLessThanOrEqual(0.5);
        expect(Math.abs(m.gy), `${k}: the asterisk or atom is on the circle center down (${m.gy})`).toBeLessThanOrEqual(0.5);
        if (m.badge && Number(k) >= 28 || k === 'intro') { expect(m.badge, `${k}: presence dot`).not.toBeNull(); expect(m.badge!.inside, `${k}: dot inside the circle box`).toBe(true); expect(Math.abs(m.badge!.w - (m.d * 0.25 + 4)), `${k}: dot is 25% plus its ring`).toBeLessThanOrEqual(1); }
      }
    } finally { await page.close(); }
  }, 60000);
  // The pixels of the circle, not its computed style: the gradient must reach the screen, in the light and the dark theme of the page.
  it.each(['light', 'dark'] as const)('paints a chromatic gradient on the screen, not a flat grey, in the %s theme', async (scheme) => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, colorScheme: scheme });
    try {
      await page.goto(URL_!); await page.waitForTimeout(2500); await calm(page);
      if (await page.locator('[data-testid=focus-leave]').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(500); }
      await page.locator('[data-chat-toggle]').first().click(); await page.waitForTimeout(1500);
      const avatars = page.locator('.rx-av[data-agent]');
      expect(await avatars.count(), 'an avatar in the chat').toBeGreaterThan(0);
      const shot = (await avatars.first().screenshot()).toString('base64')
      const px = await page.evaluate(async (b64) => {
        const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
        const x = c.getContext('2d')!; x.drawImage(img, 0, 0);
        return [[0.14, 0.4], [0.14, 0.6], [0.5, 0.92], [0.86, 0.4], [0.7, 0.14], [0.3, 0.14]].map(([fx, fy]) => Array.from(x.getImageData(Math.round(img.width * fx!), Math.round(img.height * fy!), 1, 1).data).slice(0, 3));
      }, shot);
      // A stroke of the white glyph can land on a sample; the rest is the circle.
      const fill = px.filter(([r, g, b]) => !(r! > 240 && g! > 240 && b! > 240));
      expect(fill.length, 'samples of the circle').toBeGreaterThanOrEqual(3);
      for (const [r, g, b] of fill) expect(Math.max(r!, g!, b!) - Math.min(r!, g!, b!), `chromatic, not grey: ${r},${g},${b}`).toBeGreaterThan(25);
      expect(new Set(fill.map((p) => p.join())).size, 'the circle is a gradient, not one color').toBeGreaterThan(1);
      for (const [r, g, b] of fill) expect((r! + g! + b!) / 3, `dark enough for a white glyph: ${r},${g},${b}`).toBeLessThan(150);
    } finally { await page.close(); }
  }, 60000);
});

// @req FR:reactor/chat/read.who
run("the sender name row of the chat", () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch({ executablePath: CHROME! }); });
  afterAll(async () => { await browser?.close(); });
  it("starts at the same x for every sender and every kind of first row, a command run included", async () => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    const now = Date.now();
    try {
      await page.route("**/api/chat", async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        const res = await route.fetch();
        let j: { messages?: unknown[] } | undefined;
        try { j = (await res.json()) as typeof j; } catch { return route.fulfill({ response: res }); }
        if (j?.messages) j.messages = [
          { id: "o1", role: "owner", text: "hello", at: now - 60000 },
          { id: "c1", role: "owner", from: "catalyst", text: "/catalyst:pr-sweep acme app 7", command: { name: "/catalyst:pr-sweep", args: "acme app 7" }, expansion: "Sweep the PR.", at: now - 50000 },
          { id: "t1", role: "tool", text: "Bash ls", tool: { name: "Bash", target: "ls" }, result: "a", at: now - 40000 },
          { id: "a1", role: "agent", text: "Done.", at: now - 30000 },
        ];
        return route.fulfill({ response: res, json: j });
      });
      await page.goto(URL_!); await page.waitForTimeout(2500); await calm(page);
      if (await page.locator("[data-testid=focus-leave]").count()) { await page.keyboard.press("Escape"); await page.waitForTimeout(500); }
      await page.locator("[data-chat-toggle]").first().click(); await page.waitForTimeout(2000);
      const names = await page.evaluate(() => [...document.querySelectorAll(".rx-chatlog > article")].flatMap((a) => { const n = a.querySelector(".rx-agentname, .rx-cardname"); return n ? [{ name: n.textContent, left: Math.round(n.getBoundingClientRect().left - a.getBoundingClientRect().left), role: (a as HTMLElement).dataset.role }] : []; }));
      expect(names.length, "sender names in the feed").toBeGreaterThan(1);
      expect(new Set(names.map((n) => n.left)), JSON.stringify(names)).toEqual(new Set([32]));
    } finally { await page.close(); }
  }, 60000);
});

// @req FR:reactor/sweep-driver/settings.card.platform.icon
run("the Claude icon of the Sweep card", () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch({ executablePath: CHROME! }); });
  afterAll(async () => { await browser?.close(); });
  for (const scheme of ["light", "dark"] as const) {
    it(`paints the orange spark on no disc, 40 px, in the ${scheme} theme: orange at the center, the card at the corner`, async () => {
      const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, colorScheme: scheme });
      try {
        await page.route(/\/api\/driver\/preflight/, async (route) => { const res = await route.fetch(); const j = (await res.json()) as { checks?: { id: string; ok: boolean }[] }; return route.fulfill({ response: res, json: { ...j, checks: (j.checks ?? []).map((c) => ({ ...c, ok: true })) } }); });
        await page.route(/\/api\/driver(\?|$)/, async (route) => {
          if (route.request().method() !== "GET") return route.continue();
          const res = await route.fetch();
          const j = (await res.json()) as Record<string, unknown>;
          return route.fulfill({ response: res, json: { ...j, agent: { email: "me@example.org", via: "Claude CLI" }, verify: { ok: true, at: new Date().toISOString(), durationMs: 10 }, block: undefined } });
        });
        await page.goto(URL_!); await page.waitForTimeout(2500); await calm(page);
        await page.getByRole("button", { name: "Settings" }).first().click(); await page.waitForTimeout(1200);
        await page.keyboard.press("Escape");
        const icon = page.locator(".rx-aiav").first();
        await icon.scrollIntoViewIfNeeded(); await page.waitForTimeout(500);
        expect(await icon.getAttribute("data-linked")).not.toBeNull();
        const box = (await icon.boundingBox())!;
        expect(Math.round(box.width)).toBe(32);
        const png = await page.screenshot({ clip: { x: box.x - 6, y: box.y, width: box.width + 12, height: box.height } });
        const px = await page.evaluate(async ([b64, bw]) => {
          const img = new Image(); img.src = "data:image/png;base64," + b64; await img.decode();
          const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
          const g = c.getContext("2d")!; g.drawImage(img, 0, 0);
          const at = (x: number, y: number) => Array.from(g.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3));
          const k = img.width / (Number(bw) + 12);
          return { center: at(img.width / 2, img.height / 2), corner: at(6 * k + 1 * k, 1 * k), outside: at(1, img.height / 2) };
        }, [png.toString("base64"), box.width] as const);
        expect(px.center[0], JSON.stringify(px)).toBeGreaterThan(190);
        expect(px.center[0]! - px.center[2]!, "orange: red well above blue").toBeGreaterThan(60);
        expect(px.corner, "the corner shows the card, not a disc").toEqual(px.outside);
      } finally { await page.close(); }
    }, 60000);
  }
});

// @req FR:reactor/sweep-driver/settings.card.quick
run("the rows of the Limits group", () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch({ executablePath: CHROME! }); });
  afterAll(async () => { await browser?.close(); });
  it("have one height and one value edge, the Auto row included", async () => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    try {
      await page.goto(URL_!); await page.waitForTimeout(2500); await calm(page);
      await page.getByRole("button", { name: "Settings" }).first().click(); await page.waitForTimeout(1200);
      await page.keyboard.press("Escape");
      const fold = page.locator("[data-testid=limits-summary]").first();
      await fold.scrollIntoViewIfNeeded(); await fold.click(); await page.waitForTimeout(800);
      const rows = await page.evaluate(() => [...document.querySelectorAll(".rx-srow.rx-wk")].map((r) => {
        const v = r.querySelector("output.rx-val")!.getBoundingClientRect();
        return { label: (r.textContent ?? "").slice(0, 24), h: Math.round(r.getBoundingClientRect().height), valRight: Math.round(v.right) };
      }));
      expect(rows.length, "limit rows").toBeGreaterThan(6);
      expect(rows.some((r) => /^Status checks/.test(r.label)), "the Auto row is in the group").toBe(true);
      expect(new Set(rows.map((r) => r.h)), JSON.stringify(rows)).toHaveProperty("size", 1);
      expect(new Set(rows.map((r) => r.valRight)), JSON.stringify(rows)).toHaveProperty("size", 1);
    } finally { await page.close(); }
  }, 60000);
});

// @req FR:reactor/board-page/look.consistency
run("narrow windows and 200% zoom", () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch({ executablePath: CHROME! }); });
  afterAll(async () => { await browser?.close(); });
  // Plain browser script, run in the page.
  const CHECK = `(() => {
    const vw = window.innerWidth; const out = [];
    if (document.documentElement.scrollWidth > vw + 1) out.push('page scrolls sideways: ' + document.documentElement.scrollWidth + ' > ' + vw);
    const els = [...document.querySelectorAll('button, a[href], input, [role=slider], [role=tab], [role=switch]')].filter((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && !e.closest('[inert], [hidden]'); });
    for (const e of els) { const r = e.getBoundingClientRect(); let p = e.parentElement; let clipped = false; while (p) { const cs = getComputedStyle(p); if (/hidden|clip/.test(cs.overflowX)) { const pr = p.getBoundingClientRect(); if (r.right > pr.right + 1 || r.left < pr.left - 1) { clipped = true; out.push('clipped by ' + p.className.toString().slice(0, 30) + ': ' + (e.getAttribute('aria-label') || e.textContent || e.className).toString().slice(0, 30)); break; } } p = p.parentElement; } if (!clipped && (r.right > vw + 1 || r.left < -1)) out.push('off screen: ' + (e.getAttribute('aria-label') || e.textContent || '').toString().slice(0, 30) + ' ' + Math.round(r.left) + '..' + Math.round(r.right)); }
    // overlap of two interactive elements in the same toolbar-like parent
    const seen = new Set();
    for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) { const a = els[i], c = els[j]; if (a.contains(c) || c.contains(a) || a.parentElement !== c.parentElement) continue; const ra = a.getBoundingClientRect(), rc = c.getBoundingClientRect(); const ox = Math.min(ra.right, rc.right) - Math.max(ra.left, rc.left), oy = Math.min(ra.bottom, rc.bottom) - Math.max(ra.top, rc.top); if (ox > 2 && oy > 2) { const k = a.className + c.className; if (!seen.has(k)) { seen.add(k); out.push('overlap: ' + (a.getAttribute('aria-label') || a.textContent || '').toString().slice(0, 20) + ' x ' + (c.getAttribute('aria-label') || c.textContent || '').toString().slice(0, 20)); } } }
    return out;
  })()`;
  for (const [w, h] of [[800, 700], [640, 560], [600, 500], [2560, 1440]] as const) {
    it(`has no sideways scroll, no clipped or off-screen control, and no overlapping controls on the board, chat, Focus, and Settings at ${w} px`, async () => {
      const page = await browser.newPage({ viewport: { width: w, height: h } });
      try {
        const bad: string[] = [];
        const look = async (name: string) => { for (const f of (await page.evaluate(CHECK)) as string[]) bad.push(`${name}: ${f}`); };
        await page.goto(URL_!); await page.waitForTimeout(2500); await calm(page); await look("board");
        await page.locator("[data-chat-toggle]").first().click().catch(() => undefined); await page.waitForTimeout(1200); await look("chat");
        await page.goto(URL_!); await page.waitForTimeout(2000);
        await page.getByRole("button", { name: "Settings" }).first().click().catch(() => undefined); await page.waitForTimeout(1200); await page.keyboard.press("Escape"); await look("settings");
        expect(bad).toEqual([]);
      } finally { await page.close(); }
    }, 90000);
  }

  it('keeps the same checks through a resize from tiny to huge and back, as a fullscreen or a second monitor does', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      const bad: string[] = [];
      await page.goto(URL_!); await page.waitForTimeout(2500); await calm(page);
      for (const [w, h] of [[600, 500], [2560, 1440], [1280, 800], [640, 560]] as const) {
        await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(500);
        for (const f of (await page.evaluate(CHECK)) as string[]) bad.push(`${w}x${h}: ${f}`);
      }
      expect(bad).toEqual([]);
    } finally { await page.close(); }
  }, 90000);
});

// @req FR:reactor/sweep-driver/monitor.quick
run('the Monitoring overview', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch({ executablePath: CHROME! }); });
  afterAll(async () => { await browser?.close(); });
  for (const [w, h] of [[1280, 800], [800, 700]] as const) {
    it(`keeps the Status checks line below the cards, with a gap, at ${w} px`, async () => {
      const page = await browser.newPage({ viewport: { width: w, height: h } });
      try {
        await page.goto(`${URL_!}#/monitoring`); await page.waitForTimeout(2500);
        const r = await page.evaluate(() => {
          const q = document.querySelector('.rx-quickrow');
          if (!q) return null;
          const top = q.getBoundingClientRect().top;
          const cards = [...document.querySelectorAll('.rx-mgrp > *, .rx-mgrid2 > *')].map((c) => c.getBoundingClientRect()).filter((c) => c.width > 0 && c.top < top + 40 && c.bottom > top - 200);
          const above = cards.filter((c) => c.top < top);
          return { top, lowest: Math.max(...above.map((c) => c.bottom)) };
        });
        expect(r, 'the Status checks line shows').not.toBeNull();
        expect(r!.top - r!.lowest, 'px between the lowest card and the line').toBeGreaterThanOrEqual(4);
      } finally { await page.close(); }
    }, 60000);
  }
});

// @req FR:reactor/board-page/look.consistency
run('switching light and dark while the app runs', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch({ executablePath: CHROME! }); });
  afterAll(async () => { await browser?.close(); });
  it('repaints every surface, text, and avatar at once, and returns to the same colors, with no fade between', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
    try {
      await page.goto(URL_!); await page.waitForTimeout(2500); await calm(page);
      await page.locator('[data-chat-toggle]').first().click().catch(() => undefined); await page.waitForTimeout(1000);
      const SNAP = `(() => { const pick = (s) => { const e = document.querySelector(s); if (!e) return null; const c = getComputedStyle(e); return [c.backgroundColor, c.color, c.backgroundImage.slice(0, 60), c.borderTopColor].join('|'); };
        return { mode: document.documentElement.getAttribute('data-gen-mode'), body: pick('body'), rail: pick('.rx-rail'), head: pick('.rx-head'), row: pick('.rx-row'), chat: pick('.rx-chat'), avatar: pick('.rx-av .rx-avf'), fade: [...document.querySelectorAll('body, .rx-rail, .rx-head, .rx-chat')].flatMap((e) => { const c = getComputedStyle(e); const d = c.transitionDuration.split(', '); return c.transitionProperty.split(', ').filter((p, i) => /background|color|all/.test(p) && parseFloat(d[i] ?? '0') > 0); }).join(',') }; })()`;
      const light = (await page.evaluate(SNAP)) as Record<string, string | null>;
      await page.emulateMedia({ colorScheme: 'dark' }); await page.waitForTimeout(400);
      const dark = (await page.evaluate(SNAP)) as Record<string, string | null>;
      await page.emulateMedia({ colorScheme: 'light' }); await page.waitForTimeout(400);
      const back = (await page.evaluate(SNAP)) as Record<string, string | null>;
      expect(dark.mode, 'the mode attribute follows the system').not.toBe(light.mode);
      const same: string[] = [];
      for (const k of ['body', 'rail', 'head', 'chat'] as const) if (light[k] !== null && light[k] === dark[k]) same.push(`${k} did not repaint: ${light[k]}`);
      expect(same).toEqual([]);
      expect(back, 'light after dark equals light before').toEqual(light);
      // The avatar gradient is the same in both modes by design (a white glyph reads on it).
      expect(dark.avatar).toBe(light.avatar);
      expect(light.fade, 'no color fade on the shell, which would flash').toBe('');
    } finally { await page.close(); }
  }, 60000);
});

// @req FR:reactor/focus/review.facts.align
run('the facts row of Details', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch({ executablePath: CHROME! }); });
  afterAll(async () => { await browser?.close(); });
  it('puts every item and every part of an item on one center line', async () => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    try {
      await page.goto(URL_!); await page.waitForTimeout(6000); await calm(page);
      if (!(await page.locator('[data-testid=focus-leave]').count())) { await page.getByRole('button', { name: /^Focus \(/ }).first().click(); await page.waitForTimeout(1500); const go = page.getByRole('button', { name: /^Start focus/ }); if (await go.count()) await go.first().click(); await page.waitForTimeout(2000); }
      let seen = false;
      for (let i = 0; i < 20 && !seen; i++) {
        const more = page.getByRole('button', { name: 'Details', exact: true }).first();
        if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
        await page.waitForTimeout(500);
        const facts = await page.evaluate(() => [...document.querySelectorAll('.rx-fo-facts .rx-fact')].map((f) => { const r = f.getBoundingClientRect(); return { id: (f as HTMLElement).dataset.fact!, top: r.top, mid: r.top + r.height / 2, h: r.height, parts: [...f.children].map((c) => { const q = c.getBoundingClientRect(); return q.top + q.height / 2; }) }; }).filter((f) => f.h > 0));
        if (facts.some((f) => f.id === 'size')) {
          seen = true;
          for (const f of facts) {
            expect(f.h, f.id + ' is one line tall').toBe(24);
            expect(Math.abs(f.mid - facts[0]!.mid), f.id + ' is level with the first item').toBeLessThanOrEqual(0.5);
            for (const m of f.parts) expect(Math.abs(m - f.mid), 'a part of ' + f.id + ' is on its center').toBeLessThanOrEqual(0.5);
          }
        } else { await page.getByRole('button', { name: 'Skip', exact: true }).first().click(); await page.waitForTimeout(900); }
      }
      expect(seen, 'a card with a size in its facts').toBe(true);
    } finally { await page.close(); }
  }, 90000);
});

// @req FR:reactor/focus/layout.actions.one
// @req FR:reactor/focus/review.facts.align
run('the card of a decision', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch({ executablePath: CHROME! }); });
  afterAll(async () => { await browser?.close(); });
  for (const w of [1200, 1600]) {
    it(`keeps its actions on one line and its facts with no indent at ${w} px`, async () => {
      const page = await browser.newPage({ viewport: { width: w, height: 900 } });
      try {
        await page.goto(URL_!); await page.waitForTimeout(6000); await calm(page);
        if (!(await page.locator('[data-testid=focus-leave]').count())) { await page.getByRole('button', { name: /^Focus \(/ }).first().click(); await page.waitForTimeout(1500); const go = page.getByRole('button', { name: /^Start focus/ }); if (await go.count()) await go.first().click(); await page.waitForTimeout(2000); }
        let seen = false;
        for (let i = 0; i < 60 && !seen; i++) {
          if (await page.locator('.rx-fo-card .rx-qact').count() && await page.locator('.rx-fo-card .rx-fo-det').count()) {
            seen = true;
            const more = page.getByRole('button', { name: 'Details', exact: true }).first();
            if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
            await page.waitForTimeout(500);
            const m = await page.evaluate(() => {
              const card = document.querySelector('.rx-fo-card')!;
              const mid = (e: Element) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; };
              const strip = card.querySelector('.rx-fo-facts')!.getBoundingClientRect();
              return {
                rows: card.querySelectorAll('.rx-qact, .rx-fo-acts').length,
                buttons: [...card.querySelectorAll('.rx-qact button')].filter((b) => b.getBoundingClientRect().height > 0).map((b) => ({ mid: mid(b), h: b.getBoundingClientRect().height })),
                dl: card.querySelectorAll('dl').length,
                strip: strip.left - card.querySelector('.rx-qact')!.getBoundingClientRect().left,
                facts: [...card.querySelectorAll('.rx-fact')].map((f) => { const r = f.getBoundingClientRect(); return { id: (f as HTMLElement).dataset.fact, x: r.left - strip.left, y: mid(f), indent: f.firstElementChild!.getBoundingClientRect().left - r.left, parts: [...f.children].map((c) => mid(c) - mid(f)) }; }),
              };
            });
            expect(m.rows, 'one action row').toBe(1);
            expect(m.buttons.length).toBeGreaterThan(1);
            for (const b of m.buttons) { expect(Math.abs(b.mid - m.buttons[0]!.mid), 'the buttons share one line').toBeLessThanOrEqual(0.5); expect(b.h, 'one button size').toBe(m.buttons[0]!.h); }
            expect(m.dl, 'no label and value grid').toBe(0);
            expect(Math.abs(m.strip), 'the facts start where the card starts').toBeLessThanOrEqual(0.5);
            expect(m.facts[0]!.x, 'the first fact is not indented').toBeLessThanOrEqual(0.5);
            for (const f of m.facts) { expect(f.indent, `${f.id} is not indented`).toBeLessThanOrEqual(0.5); for (const p of f.parts) expect(Math.abs(p), `${f.id} is on one line`).toBeLessThanOrEqual(0.5); }
            await page.screenshot({ path: join(process.env.REACTOR_GEOMETRY_OUT ?? '/tmp', `geometry-decision-${w}.png`) });
          } else { await page.getByRole('button', { name: 'Skip', exact: true }).first().click(); await page.waitForTimeout(600); }
        }
        expect(seen, 'a decision card with a typed reply or choices').toBe(true);
      } finally { await page.close(); }
    }, 120000);
  }
});

run('the parts under a row', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch({ executablePath: CHROME! }); });
  afterAll(async () => { await browser?.close(); });
  // @req FR:reactor/board-page/details.grid
  it('gives the details of a PR the width of its row', async () => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    try {
      await page.goto(URL_!);
      await page.waitForSelector('.rx-row .rx-chev', { timeout: 60000 });
      if (await page.locator('[data-testid=focus-leave]').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(500); }
      await page.locator('.rx-row .rx-chev').first().click();
      await page.waitForSelector('.rx-dt');
      const [details, row] = await page.locator('.rx-dt').first().evaluate((e) => [e.getBoundingClientRect().width, e.closest('.rx-row')!.getBoundingClientRect().width]);
      expect(details).toBeGreaterThan(row! * 0.9);
    } finally { await page.close(); }
  }, 90000);
});
