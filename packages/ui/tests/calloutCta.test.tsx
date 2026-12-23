import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Callout, CalloutAction } from '../src/callout';
import { causeStep, causesOf, runCauseAction, visibleCauses, type CauseAction, type CauseHandlers } from '../src/sweepCause';
import type { DriverView } from '../src/capacity';

const css = readFileSync(join(__dirname, '../src/callout.css'), 'utf8');
/** The custom properties of the block that starts with the selector. */
const vars = (selector: string): Record<string, string> => {
  const at = css.indexOf(`${selector} {`);
  const body = css.slice(at, css.indexOf('}', at));
  return Object.fromEntries([...body.matchAll(/--(rx-cta-[a-z-]+): (#[0-9a-f]{6})/g)].map((m) => [m[1]!, m[2]!]));
};
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };

// @req FR:reactor/board-page/look.callout.cta
describe('callout action colors', () => {
  const themes = { light: vars('.rx-callout'), dark: vars('[data-gen-mode=dark] .rx-callout') };
  for (const [theme, v] of Object.entries(themes)) {
    for (const tone of ['warn', 'critical', 'info', 'success']) {
      it(`reads at 4.5 to 1 or more in the ${theme} theme: ${tone}, at rest and on hover`, () => {
        expect(ratio(v[`rx-cta-${tone}-fg`]!, v[`rx-cta-${tone}-bg`]!)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(v[`rx-cta-${tone}-fg`]!, v[`rx-cta-${tone}-hover`]!)).toBeGreaterThanOrEqual(4.5);
      });
    }
    it(`keeps the focus ring visible against the page in the ${theme} theme`, () => {
      expect(ratio(v['rx-cta-focus']!, theme === 'light' ? '#dbd1b9' : '#60581e')).toBeGreaterThanOrEqual(3);
    });
  }
  it('makes the warn button darker than the banner and lights it on hover', () => {
    expect(lum(themes.light['rx-cta-warn-bg']!)).toBeLessThan(lum('#dbd1b9'));
    expect(lum(themes.dark['rx-cta-warn-hover']!)).toBeGreaterThan(lum(themes.dark['rx-cta-warn-bg']!));
  });
  it('draws a focus ring and the border of the tone', () => {
    expect(css).toMatch(/\.rx-callout-cta:focus-visible \{ outline: 2px solid/);
    expect(css).toMatch(/\.rx-callout-cta \{[^}]*border: 1px solid var\(--rx-cta-line\)/);
  });
  it('keeps the tokens in the shared Callout alone', () => {
    const all = ['page.css', 'notify.css', 'settings.css', 'monitor.css', 'flyout.css'].map((f) => readFileSync(join(__dirname, '../src', f), 'utf8')).join('\n');
    expect(all).not.toMatch(/--rx-cta-/);
  });
  it('shows the action in the callout and runs it', () => {
    const run = vi.fn();
    render(<Callout tone="warn"><span>Text</span><CalloutAction onClick={run}>Fix it</CalloutAction></Callout>);
    fireEvent.click(screen.getByRole('button', { name: 'Fix it' }));
    expect(run).toHaveBeenCalledOnce();
    expect(screen.getByRole('status')).toHaveAttribute('data-tone', 'warn');
  });
});

const view = (over: Partial<DriverView> = {}): DriverView => ({ enabled: true, state: 'running', capacity: { meters: [{ kind: 'sessions', used: 1, limit: 3 }], binding: 'sessions' }, ...over } as DriverView);
const handlers = (): CauseHandlers & Record<CauseAction, ReturnType<typeof vi.fn>> => ({ resume: vi.fn(), signin: vi.fn(), setup: vi.fn(), storage: vi.fn(), folder: vi.fn() });
const ALL: CauseAction[] = ['resume', 'storage', 'signin', 'setup', 'folder'];

// @req FR:reactor/sweep-driver/status.banner.target
describe('every cause action changes what the owner sees, or hides', () => {
  const spots = [{}, { monitoring: true, tab: 'overview' }, { monitoring: true, tab: 'system' }, { monitoring: true, tab: 'system', canReveal: true }, { canReveal: true }];
  for (const a of ALL) {
    it(`${a}: from every place it runs one handler, or hides`, () => {
      for (const here of spots) {
        const h = handlers();
        const did = runCauseAction(a, h, here);
        const calls = ALL.reduce((n, k) => n + h[k].mock.calls.length, 0);
        expect(did ? calls : calls === 0).toBeTruthy();
        expect(did ? h[a].mock.calls.length : 0).toBe(did ? 1 : 0);
        expect(causeStep(a, here) === 'hide').toBe(!did);
      }
    });
  }
  it('hides Open storage at the System tab of Monitoring, and goes there from anywhere else', () => {
    expect(causeStep('storage', { monitoring: true, tab: 'system' })).toBe('hide');
    expect(causeStep('storage', { monitoring: true, tab: 'overview' })).toBe('go');
    expect(causeStep('storage', {})).toBe('go');
  });
  it('hides Show Reactor folder when the host cannot show a folder', () => {
    expect(causeStep('folder', {})).toBe('hide');
    expect(causeStep('folder', { canReveal: true })).toBe('act');
  });
  it('offers both actions for a full disk, and drops each one that would change nothing', () => {
    const [c] = causesOf(view({ workspace: { volume: { usedMB: 95, totalMB: 100 } } as never }));
    expect(c).toMatchObject({ id: 'disk', cta: { action: 'storage' }, cta2: { label: 'Show Reactor folder', action: 'folder' } });
    expect(visibleCauses([c!], { monitoring: true, tab: 'system' })[0]).not.toHaveProperty('cta');
    expect(visibleCauses([c!], { monitoring: true, tab: 'system' })[0]).not.toHaveProperty('cta2');
    expect(visibleCauses([c!], { canReveal: true })[0]).toMatchObject({ cta: { action: 'storage' }, cta2: { action: 'folder' } });
  });
  it('maps every cause of the list to an action that is known', () => {
    const all = causesOf(view({ state: 'paused', quota: { resetAt: new Date(Date.now() + 60_000).toISOString() } as never, workspace: { volume: { usedMB: 98, totalMB: 100 } } as never }));
    for (const c of all) for (const x of [c.cta, c.cta2]) if (x) expect(ALL).toContain(x.action);
  });
});
