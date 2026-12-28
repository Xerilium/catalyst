import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { act, render, screen, waitFor } from '@testing-library/react';
import { ready, REFRESH } from './rig';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { Config, getActiveI18n, initI18n } from '../src/genesis';
import { QueuePage, type QueueHost } from '../src';
import { EN } from '../src/strings';
import { media } from './setup';
import { saveTheme } from '../src/theme';

const root = join(__dirname, '..');
const golden: QueueList = JSON.parse(readFileSync(join(root, '..', 'queue', 'tests', 'fixtures', 'boards', 'mixed.queue.json'), 'utf8'));
const genesisValues = readFileSync(createRequire(import.meta.url).resolve('@xerilium/genesis-ui/values.css'), 'utf8');
const mockup = readFileSync(join(root, '..', '..', '.xe', 'features', 'reactor', 'board-page', 'mockup', 'index.html'), 'utf8');
const css = readFileSync(join(root, 'src', 'page.css'), 'utf8');
const sources = readdirSync(join(root, 'src')).filter((f) => /\.(tsx?|css)$/.test(f)).map((f) => [f, readFileSync(join(root, 'src', f), 'utf8')] as const);

const host = (over: Partial<QueueHost> = {}): QueueHost => ({ queue: async () => golden, subscribe: () => () => undefined, act: async () => undefined, open: () => undefined, ...over });
const show = async (h = host()) => { const r = render(<QueuePage host={h} />); await ready(); return r; };

afterEach(() => { Config.load([]); document.documentElement.removeAttribute('data-gen-theme'); document.documentElement.removeAttribute('data-gen-mode'); });

// @req FR:reactor/board-page/look.region
describe('theme region', () => {
  it('wraps the page in a Genesis theme region and sets the theme on the document', async () => {
    const { container } = await show();
    const region = container.querySelector('[data-gen-theme]');
    expect(region).toHaveAttribute('data-gen-theme', 'genesis');
    expect(region).toHaveAttribute('data-gen-mode', 'light');
    expect(document.documentElement).toHaveAttribute('data-gen-theme', 'genesis');
  });
  // @req FR:reactor/board-page/look.region.theme
  it('follows the OS mode when ui.theme is auto or unset', async () => {
    media.dark = true;
    const { container } = await show();
    expect(container.querySelector('[data-gen-theme]')).toHaveAttribute('data-gen-mode', 'dark');
  });
  // @req FR:reactor/board-page/settings.appearance.web
  it('follows the saved Theme choice in a browser, with no shell to set the system theme, and System follows the OS', async () => {
    const { container } = await show();
    const mode = () => container.querySelector('[data-gen-theme]')!.getAttribute('data-gen-mode');
    act(() => saveTheme('dark'));
    await waitFor(() => expect(mode()).toBe('dark'));
    expect(document.documentElement).toHaveAttribute('data-gen-mode', 'dark');
    act(() => saveTheme('light'));
    await waitFor(() => expect(mode()).toBe('light'));
    media.dark = true;
    act(() => saveTheme('system'));
    await waitFor(() => expect(mode()).toBe('dark'));
    act(() => saveTheme('system'));
  });
  // @req FR:reactor/board-page/look.region.theme
  it('follows a pinned ui.theme', async () => {
    Config.load([{ 'ui.theme': 'genesis-dark' }]);
    const { container } = await show();
    expect(container.querySelector('[data-gen-theme]')).toHaveAttribute('data-gen-mode', 'dark');
  });
});

describe('values', () => {
  const declared = new Set([...genesisValues.matchAll(/(--gen-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  // @req FR:reactor/board-page/look.values
  // @req FR:reactor/board-page/look.values.none
  it('declares no color or font family in the page styles', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|light-dark)\(|font-family\s*:\s*(?!var\(--gen-)\S|\bfont:|\bcolor-scheme\b/);
  });
  // @req FR:reactor/board-page/look.values.none
  it('inlines no color in the page code', () => {
    // The logo keeps fixed brand colors in literal stops. @req FR:reactor/board-page/settings.about.logo
    for (const [f, s] of sources.filter(([n]) => /\.tsx?$/.test(n) && n !== 'mark.tsx')) expect(s, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/);
  });
  // @req FR:reactor/board-page/look.values.known
  it('uses only --gen- names that Genesis declares, in the page and the mockup', () => {
    expect(declared.size).toBeGreaterThan(100);
    for (const [f, s] of [...sources, ['mockup', mockup] as const]) {
      for (const m of s.matchAll(/(--gen-[a-z0-9-]+)/g)) expect(declared.has(m[1]!), `${f}: ${m[1]}`).toBe(true);
    }
  });
  // Two sheets that style one class name clash: the board comment cell once moved and greyed the Monitoring meters.
  // @req FR:reactor/sweep-driver/monitor.meters
  it('starts a rule for each class name in one style sheet only, except the shared note, hint, and error', () => {
    const shared = new Set(['.rx-err', '.rx-hint', '.rx-note']);
    const heads = (f: string) => new Set([...readFileSync(join(root, 'src', f), 'utf8').matchAll(/^(\.rx-[a-z0-9-]+)[\s{]/gm)].map((m) => m[1]!));
    const page = heads('page.css');
    const both = [...heads('settings.css'), ...heads('about.css')].filter((c) => page.has(c) && !shared.has(c));
    expect(both).toEqual([]);
  });
  // @req FR:reactor/board-page/look.values.known
  it('keeps each mockup value the same as the Genesis declaration of that name', () => {
    const decls = [...mockup.matchAll(/(--gen-[a-z0-9-]+)\s*:\s*([^;}]+)[;}]/g)];
    expect(decls.length).toBeGreaterThan(10);
    for (const [, name, value] of decls) {
      const same = (v: string) => v.replace(/\s+/g, '').replace(/"/g, "'");
      const found = [...genesisValues.matchAll(new RegExp(`${name}\\s*:\\s*([^;]+);`, 'g'))].map((m) => same(m[1]!));
      expect(found, name).toContain(same(value!));
    }
  });
});

// @req FR:reactor/board-page/look.controls
describe('controls', () => {
  it('builds buttons and links from Fluent UI, and banners from the shared Callout', async () => {
    await show(host({ queue: async () => ({ ...golden, limitedUntil: new Date(2026, 11, 1, 14, 5).toISOString() }) }));
    expect(screen.getByRole('button', { name: REFRESH })).toHaveClass('fui-Button');
    expect(screen.getAllByRole('link')[0]).toHaveClass('fui-Link');
    expect(screen.getByText(/GitHub rate limit reached/).closest('.rx-callout')).not.toBeNull();
  });
});

// @req FR:reactor/board-page/look.words
describe('words', () => {
  it('reads each word from the active catalog, with English as the base', async () => {
    const before = getActiveI18n();
    await show();
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Reactor'));
    expect(before).toBeNull();
    await initI18n({ en: { reactor: { ...EN, title: 'Open work' } } });
    render(<QueuePage host={host()} />);
    await waitFor(() => expect(screen.getAllByRole('heading', { level: 1 })[1]).toHaveTextContent('Open work'));
  });
});

// @req FR:reactor/board-page/state.crash
describe('crash', () => {
  it('shows a plain card with Reload when the page throws', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<QueuePage host={host({ subscribe: () => { throw new Error('boom'); } })} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Reactor hit a problem it could not recover from');
    log.mockRestore();
  });
});

describe('updated rows', () => {
  // @req FR:reactor/board-page/read.viewed.bold
  it('draws an updated row in the semibold token with no dot, and keeps the columns fixed', () => {
    const line = (sel: string) => css.split('\n').find((l) => l.startsWith(`${sel} {`)) ?? '';
    expect(css).not.toMatch(/data-viewed=updated\]::before/);
    expect(line('.rx-row[data-viewed=updated] .rx-rl [data-cell=subject], .rx-row[data-viewed=updated] .rx-rl [data-cell=feature]')).toContain('font-weight: var(--gen-type-weight-semibold)');
    // The bold cells sit in tracks of a fixed or flexible width, so a wider glyph never moves a column.
    expect(line('.rx-rl')).toContain('minmax(0, 9ch) minmax(0, 1fr)');
  });
});

// @req FR:reactor/board-page/look.native
describe('rail polish', () => {
  const rule = (sel: string) => css.split('\n').filter((l) => l.startsWith(sel)).join('\n');
  it('keeps the count badges AA, with no opacity on text, and the nav icons at one size', () => {
    // The selected tile's count is the primary badge, a brand fill; every other count is the secondary badge, dark. @req FR:reactor/board-page/filter.scope.tile.badge
    expect(rule('.rx-tc {')).toMatch(/background: var\(--gen-color-neutral-40\)[^\n]*color: var\(--gen-color-text-primary\)/);
    expect(rule('.rx-tile[aria-pressed=true] .rx-tc')).toMatch(/background: var\(--rx-seg-fill\)[^\n]*color: var\(--gen-color-text-on-brand\)/);
    expect(rule('.rx-rail[data-wide] .rx-tc[data-empty]')).not.toMatch(/opacity/);
    expect(rule('.rx-tc {')).not.toMatch(/11px|border-radius: \d/);
    expect(rule('.rx-tg {')).toContain('width: 20px');
    expect(css).not.toMatch(/\.rx-rail\[data-wide\] \.rx-tg \{/);
  });
  it('draws no state dot on the Sweep item, and no edge bar on Mac', () => {
    expect(css).not.toContain('.rx-capdot');
    expect(css).toContain('html[data-platform=darwin] .rx-tile[aria-pressed=true]::before { display: none; }');
  });
  it('uses radius tokens, not raw pixels, for the pills and boxes', () => {
    for (const s of ['.rx-capst {', '.rx-trip {', '.rx-urx {', '.rx-px {']) expect(rule(s)).not.toMatch(/border-radius: \d/);
  });
});

describe('popover mount roots', () => {
  /** Fluent mounts menus and popovers in a root that has pointer-events none; its children must turn them back on, or the menu is dead. @req FR:reactor/sweep-driver/gauge.popover.state */
  it('turns pointer events back on for the children of every pointer-events none mount root', () => {
    const all = sources.filter(([f]) => f.endsWith('.css')).map(([, c]) => c).join('\n');
    for (const root of ['.rx-flyroot', '.rx-layer']) {
      const none = new RegExp('(^|\\n)' + root.replace('.', '\\.') + ' \\{[^}]*pointer-events: none');
      expect(all).toMatch(none);
      expect(all, `${root} children must take pointer events`).toMatch(new RegExp(root.replace('.', '\\.') + ' > \\* \\{[^}]*pointer-events: auto'));
    }
  });
});

// @req FR:reactor/board-page/look.header.list.age.narrow
describe('narrow header', () => {
  it('keeps the milestone to 4 characters at least and lets it shorten, so nothing overlaps it', () => {
    expect(css).toMatch(/\.rx-rpin > \[data-cell=milestone\] \.rx-ms \{ min-width: 4ch; \}/);
    expect(css).toMatch(/@container board \(max-width: 419px\) \{ \.rx-rl > \.rx-rpin \{ grid-column: 5 \/ 8; grid-row: 3; \} \}/);
    expect(css).toMatch(/\[data-cell=extras\] \{ min-width: 0; overflow: hidden;/);
  });
  it('lets the count after the title shorten and hides a fresh updated time below 480 px', () => {
    expect(css).toMatch(/\.rx-ttl > span \{[^}]*min-width: 0;[^}]*text-overflow: ellipsis/);
    expect(css).toMatch(/@media \(max-width: 480px\) \{ \.rx-hage:not\(\.rx-stale\) \{ display: none; \} \}/);
  });
});

// @req FR:reactor/chat/presence.toggle
describe('presence dot on the Chat tab', () => {
  it('has no margin of its own, so only the xs gap of the segment button sits between the dot and the label', () => {
    const chat = readFileSync(join(root, 'src', 'chat.css'), 'utf8');
    expect(chat).toMatch(/\.rx-segpres \{ display: inline-flex; align-items: center; \}/);
    expect(readFileSync(join(root, 'src', 'settings.css'), 'utf8')).toMatch(/\.rx-segb \{[^}]*gap: var\(--gen-space-xs\)/);
  });
});
