import { join } from 'node:path';
import { S } from '../src/strings';
import { settingName } from '../src/monitor';
import { glyphFit } from '../src/CapacityGauge';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueuePage, SettingsView, type DriverView, type PolicyView, type Run } from '../src';
import type { Cause, Preflight, Usage } from '../src/capacity';
import { badgeOf, queueTotals, railText } from '../src/capacity';
import { mk, NOW, rig, ready } from './rig';
import { view, run, PASS, SIGNED_OUT, drive, page, ring } from './driverRig';

beforeEach(() => { localStorage.clear(); history.replaceState(null, '', '/'); });
afterEach(() => { vi.useRealTimers(); });

describe('held because of sign-in', () => {
  const held = (signIn: 'expired' | 'none') => view({ state: 'waiting', hold: 'check', reason: 'Cannot run: Claude Code is not signed in.', signIn, aiActions: { ready: false, reason: 'Sign in to Claude Code', fix: 'setup' } } as never);
  /**
   * @req FR:reactor/sweep-driver/held.signin
   * @req FR:reactor/sweep-driver/held.signin.copy
   */
  it.each([['none', 'Not signed in'], ['expired', 'Sign-in expired']] as const)('keeps Auto in the first segment for %s, and the second segment is the one Sign in button', async (kind, words) => {
    const user = userEvent.setup();
    const d = await page(drive(held(kind)));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    const seg = dlg.querySelector('.rx-aseg') as HTMLElement;
    expect(seg).toHaveAttribute('data-state', 'error');
    const first = seg.querySelector('.rx-asa') as HTMLElement;
    expect(first.textContent).toBe('Auto');
    expect(seg.textContent).not.toContain(words);
    // No menu and no chevron: the second segment is the button. And no second Sign in, no extra line.
    expect(within(seg).queryByRole('button', { name: /Open menu/ })).toBeNull();
    const cta = within(seg).getByRole('button', { name: 'Sign in' });
    expect(cta).toHaveAttribute('data-appearance', 'primary');
    expect(within(dlg).getAllByRole('button', { name: 'Sign in' })).toHaveLength(1);
    expect(dlg.querySelector('.rx-capn')).toBeNull();
    expect(within(dlg).queryByRole('button', { name: 'Set up Auto-sweep' })).toBeNull();
    await user.click(cta);
    expect(d.host.pauseDriver).toHaveBeenCalledWith(false);
  });
  /** @req FR:reactor/sweep-driver/held.signin.tone */
  it('is red with an exclamation in the nav, not the paused look, and the tip and name say so', async () => {
    await page(drive(held('expired')));
    const b = await ring();
    const ringEl = b.querySelector('.rx-ring') as SVGElement;
    expect(ringEl).toHaveAttribute('data-tone', 'error');
    expect(b.querySelector('.rx-ringsi .rx-si[data-tone=critical] svg')).not.toBeNull();
    expect(b.getAttribute('aria-label')).toMatch(/Sign-in expired/);
    expect(b.getAttribute('aria-label')).not.toMatch(/paused/i);
  });
  /** @req FR:reactor/sweep-driver/held.signin.tone */
  it('keeps the held look for the other held causes, and marks the segments apart', () => {
    const css = (require('node:fs') as typeof import('node:fs')).readFileSync(`${__dirname}/../src/page.css`, 'utf8');
    expect(css).toMatch(/\.rx-ring\[data-tone=error\] \{ color: var\(--gen-color-status-error-fg\)/);
    expect(css).toMatch(/\.rx-aseg\[data-state=error\]/);
    expect(css).toMatch(/\.rx-aseg > :nth-child\(n\+2\) \{[^}]*border-inline-start: 1px solid/);
  });
  /** @req FR:reactor/sweep-driver/held.signin.wrap */
  it('lets the note flow in the space it has, with no fixed box that cuts a phrase', () => {
    const css = (require('node:fs') as typeof import('node:fs')).readFileSync(`${__dirname}/../src/page.css`, 'utf8');
    expect(css).toMatch(/\.rx-capn \{[^}]*flex-wrap: wrap/);
  });
});

describe('the sweep run state', () => {
  const sw = (sweepRun: Record<string, unknown>) => view({ flyout: { sessions: { reactor: 0, outside: 0, limit: 3, items: [] }, servers: { reactor: 0, outside: 0, limit: 3, items: [] }, liveServers: [], quick: { running: 0, queued: 0 }, nav: { active: 0, queued: 0 }, sweep: { state: 'running', intervalMs: 600000 }, sweepRun } as never });
  /**
   * @req FR:reactor/sweep-driver/sweep.run.show
   * @req FR:reactor/sweep-driver/sweep.run.nav
   */
  it('shows Sweeping… with a spinner for the pie, Checking n of m PRs, and a spinner on the nav button while a sweep runs', async () => {
    const user = userEvent.setup();
    await page(drive(sw({ running: true, checked: 2, total: 5 })));
    const b = await ring();
    expect(b).toHaveAttribute('data-sweeping');
    expect(b.querySelector('.fui-Spinner')).not.toBeNull();
    await user.click(b);
    const dlg = await screen.findByRole('dialog');
    const seg = dlg.querySelector('.rx-aseg') as HTMLElement;
    expect(seg.textContent).toContain('Sweeping…');
    expect(seg.querySelector('.fui-Spinner')).not.toBeNull();
    expect(seg.querySelector('.rx-pie')).toBeNull();
    expect(within(dlg).getByRole('region', { name: 'Checking PRs' }).textContent).toContain('Sweeping 2 of 5 PRs');
  });
  /** @req FR:reactor/sweep-driver/queue.drain */
  it('shows the minutes to clear the queue as one quiet line, and hides it at 0', async () => {
    const user = userEvent.setup();
    await page(drive(sw({ running: false, drainMin: 25 } as never)));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText('About 25 min to clear the queue')).toBeInTheDocument();
  });
  it('hides the clear time when the queue is empty', async () => {
    const user = userEvent.setup();
    await page(drive(sw({ running: false, drainMin: 0 } as never)));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).queryByText(/to clear the queue/)).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/sweep.status */
  it('shows the step of the sweep on one line, in place of the bare Sweeping…', async () => {
    const user = userEvent.setup();
    await page(drive(sw({ running: true, checked: 0, total: 0, status: 'Running 3 of 24: FH 640 rebase' } as never)));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    const line = within(dlg).getByRole('region', { name: 'Checking PRs' }).querySelector('.rx-swst > span') as HTMLElement;
    expect(line.textContent).toBe('Running 3 of 24: FH 640 rebase');
    expect(line).toHaveAttribute('title', 'Running 3 of 24: FH 640 rebase');
  });
  /** @req FR:reactor/sweep-driver/stop.finish */
  it('offers Finish current work, then stop first, and calls the host without stopping any session', async () => {
    const user = userEvent.setup();
    const d = drive(view());
    (d.host as unknown as Record<string, unknown>).stopFinish = vi.fn(async () => structuredClone(d.s.view));
    await page(d);
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: 'Auto-sweep: Running. Open menu' }));
    const items = (await screen.findAllByRole('menuitem')).map((m) => m.textContent);
    expect(items.indexOf('Finish current work, then stop')).toBeLessThan(items.indexOf('Stop and save'));
    await user.click(screen.getByRole('menuitem', { name: /^Finish current work/ }));
    await waitFor(() => expect((d.host as unknown as { stopFinish: ReturnType<typeof vi.fn> }).stopFinish).toHaveBeenCalled());
    expect((d.host as unknown as { stopAndSave?: unknown }).stopAndSave).toBeUndefined();
  });
  /** @req FR:reactor/sweep-driver/sweep.run.last */
  it('hides the Quick actions area, and the last result, when no checks run', async () => {
    const user = userEvent.setup();
    await page(drive(sw({ running: false, last: { at: new Date(NOW - 5 * 60_000).toISOString(), changed: 3, queued: 2 } })));
    const b = await ring();
    expect(b).not.toHaveAttribute('data-sweeping');
    await user.click(b);
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).queryByRole('region', { name: 'Checking PRs' })).toBeNull();
    expect(dlg.textContent).not.toMatch(/Finished/);
    expect(dlg.querySelector('.rx-aseg')?.textContent).not.toContain('Sweeping');
  });
  /** @req FR:reactor/sweep-driver/sweep.run.now */
  it('shows Sweeping… at once when Run now is picked, before the host answers', async () => {
    const user = userEvent.setup();
    let free!: () => void;
    const d = drive(view({}));
    d.host.sweepNow = vi.fn(() => new Promise<never>((ok) => { free = () => ok(structuredClone(d.s.view) as never); })) as never;
    await page(d);
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    const seg = dlg.querySelector('.rx-aseg') as HTMLElement;
    await user.click(within(seg).getByRole('button', { name: /Open menu/ }));
    await user.click(await screen.findByRole('menuitem', { name: /^Run now/ }));
    await waitFor(() => expect(dlg.querySelector('.rx-aseg')?.textContent).toContain('Sweeping…'));
    await act(async () => { free(); });
    await waitFor(() => expect(dlg.querySelector('.rx-aseg')?.textContent).not.toContain('Sweeping'));
  });
});

describe('Settings from the state menu', () => {
  /** @req FR:reactor/chat/tori.setting.nest */
  it('nests Let Tori fix problems under the Auto-sweep row, with its cost line in an info balloon', async () => {
    localStorage.clear();
    const user = userEvent.setup();
    const st = { fixing: false, copy: 'Uses AI. At most 4 checks per hour.', offers: [], budget: { max: 4, used: 0, left: 4, day: { max: 24, used: 0 } } };
    const tori = { status: vi.fn(async () => st), activity: vi.fn(async () => []), fix: vi.fn(async () => st), offer: vi.fn(), startAuto: vi.fn() };
    const r = rig([mk(1, 'review')], {}, {}, drive().host as never);
    (r.h as unknown as { chat: unknown }).chat = { tori };
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(await ring());
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Auto-sweep: Running. Open menu' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Settings' }));
    const sw = await screen.findByRole('switch', { name: 'Let Tori fix problems' });
    // A direct child of the fold, so it takes the indent of Auto-sweep runs every.
    expect(sw.closest('.rx-srow')!.parentElement).toHaveClass('rx-kids');
    expect(screen.getByTestId('auto-min').closest('.rx-srow')!.parentElement).toBe(sw.closest('.rx-srow')!.parentElement);
    expect(within(sw.closest('.rx-srow') as HTMLElement).getByRole('button', { name: 'Information' })).toBeInTheDocument();
  });
  /** @req FR:reactor/sweep-driver/gauge.popover.auto */
  it('opens Settings scrolled to the Sweep section with its Details fold open', async () => {
    localStorage.clear();
    const user = userEvent.setup();
    const scroll = vi.fn();
    (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = scroll;
    await page();
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: 'Auto-sweep: Running. Open menu' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Settings' }));
    await screen.findByRole('heading', { level: 2, name: 'Settings' });
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    expect((scroll.mock.contexts[0] as HTMLElement).getAttribute('data-section')).toBe('sweep');
    // The Details fold opens; the Limits fold stays closed.
    expect(await screen.findByRole('button', { name: 'Hide details' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show limits' })).toBeTruthy();
  });
});

describe('KPIs from the host census', () => {
  /** @req FR:reactor/sweep-driver/gauge.popover.kpi.source */
  it('reads the Sessions and Servers figures from the host items, cloud included', async () => {
    const user = userEvent.setup();
    const flyout = {
      sessions: { reactor: 3, outside: 0, limit: 3, items: [{ id: 'a', key: 'acme/app#1', kind: 'review' }, { id: 'b', key: 'acme/app#2', kind: 'sweep' }, { id: 'c', key: 'acme/web#3', kind: 'review', cloud: true }] },
      servers: { reactor: 2, outside: 0, limit: 2, items: [{ key: 'acme/web#9', kind: 'live', count: 1, name: 'web 9', url: 'http://localhost:4100' }, { key: 'sess-1', kind: 'session', count: 1, name: 'Sweep on app' }] },
    };
    await page(drive(view({ flyout } as never), [run('a'), run('b', { key: 'acme/app#2' }), run('c', { key: 'acme/web#3', backend: 'cloud' })]));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    const vals = Object.fromEntries(within(dlg).getAllByRole('meter').map((m) => [m.getAttribute('aria-label'), m.getAttribute('aria-valuetext')]));
    expect(vals.Sessions).toBe('3 of 3');
    expect(vals.Servers).toBe('2 of 2');
    expect(within(dlg).getByRole('region', { name: 'Servers' }).querySelectorAll('li')).toHaveLength(2);
  });
});

describe('the flyout Auto control by state', () => {
  const open = async (v: ReturnType<typeof view>) => {
    const user = userEvent.setup();
    await page(drive(v));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    return { user, dlg, seg: dlg.querySelector('.rx-aseg') as HTMLElement };
  };
  const menu = async (user: ReturnType<typeof userEvent.setup>, seg: HTMLElement, name: RegExp) => {
    // The cause icon button names the state too; the state button is the other one.
    await user.click(within(seg).getAllByRole('button', { name }).find((b) => !b.classList.contains('rx-causeb'))!);
    return screen.findAllByRole('menuitem');
  };
  const enabled = (items: HTMLElement[]) => Object.fromEntries(items.map((i) => [i.textContent, i.getAttribute('aria-disabled') !== 'true']));
  /** @req FR:reactor/sweep-driver/status.auto */
  it('1: disabled and never signed in shows Sign in as the state', async () => {
    const { seg } = await open(view({ enabled: false, state: 'off', signIn: 'none' } as never));
    expect(within(seg).getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(seg.querySelector('.rx-asa')!.textContent).toBe('Auto');
  });
  /** @req FR:reactor/sweep-driver/status.menu */
  it('2: disabled and signed in shows Disabled with Run once, Start, and Settings enabled', async () => {
    const { user, seg } = await open(view({ enabled: false, state: 'off' }));
    expect(enabled(await menu(user, seg, /Disabled/))).toEqual({ 'Run once': true, Start: true, Settings: true });
  });
  /**
   * @req FR:reactor/sweep-driver/status.menu
   * @req FR:reactor/sweep-driver/status.defaults.label
   * @req FR:reactor/sweep-driver/status.defaults.state
   */
  it('3: running shows Running with Pause, Stop and save, Run now, and Settings', async () => {
    const { user, seg } = await open(view());
    expect(seg.querySelector('.rx-asa')!.textContent).toBe('Auto');
    expect((await menu(user, seg, /Running/)).map((i) => i.textContent)).toEqual(['Run now', 'Pause', 'Finish current work, then stop', 'Stop and save', 'Settings']);
  });
  /** @req FR:reactor/sweep-driver/status.menu */
  it('4: paused shows Paused with Resume, Stop and save, Run now', async () => {
    const { user, seg } = await open(view({ state: 'paused', pausedBy: 'owner' }));
    expect(enabled(await menu(user, seg, /Paused/))).toMatchObject({ Resume: true, 'Stop and save': true, 'Run now': true });
  });
  /** @req FR:reactor/sweep-driver/status.menu */
  it('5 and 6: a limit over, or sessions at the limit, keeps Running and Run now enabled', async () => {
    for (const meters of [[{ kind: 'sessions', used: 1, limit: 3 }, { kind: 'cpu', used: 97, limit: 85 }], [{ kind: 'sessions', used: 3, limit: 3 }, { kind: 'cpu', used: 10, limit: 85 }]]) {
      cleanup();
      const { user, seg } = await open(view({ state: 'waiting', hold: 'load', capacity: { binding: 'cpu', meters } } as never));
      expect(enabled(await menu(user, seg, /Running/))).toMatchObject({ 'Run now': true });
      expect(screen.queryByText(/Waiting|Busy|Held/)).toBeNull();
    }
  });
  /** @req FR:reactor/sweep-driver/status.menu */
  it('7: sign-in expired while paused keeps Paused, with Resume and Run now off', async () => {
    const { user, seg } = await open(view({ state: 'paused', signIn: 'expired' } as never));
    expect(enabled(await menu(user, seg, /Paused/))).toMatchObject({ Resume: false, 'Run now': false, Settings: true });
  });
  /** @req FR:reactor/sweep-driver/status.auto */
  it('8: a full setup block shows its required action as the button; a partial one keeps Running with Start off and Run now on', async () => {
    const full = await open(view({ state: 'waiting', hold: 'check', block: { kind: 'setup', level: 'full', label: 'Install Claude Code' } } as never));
    expect(within(full.seg).getByRole('button', { name: 'Install Claude Code' })).toBeInTheDocument();
    cleanup();
    const part = await open(view({ state: 'waiting', hold: 'check', block: { kind: 'setup', level: 'partial', label: 'Set up cloud runs' } } as never));
    expect(enabled(await menu(part.user, part.seg, /Running/))).toMatchObject({ 'Run now': true });
  });
  /** @req FR:reactor/sweep-driver/status.quota.severity */
  it.each([['yellow while holding', 5, 'warn'], ['red when the reset is far', 40, 'critical']] as const)('the quota banner is %s, first in the flyout, with the status icon', async (_n, mins, tone) => {
    const { dlg } = await open(view({ state: 'waiting', quota: { resetAt: new Date(Date.now() + mins * 60_000).toISOString() } } as never));
    const body = dlg.querySelector('.rx-capbody') as HTMLElement;
    const banner = dlg.querySelector('.rx-capn') as HTMLElement;
    expect(banner.getAttribute('data-tone')).toBe(tone);
    expect(banner.querySelector('.rx-si[data-tone=' + (tone === 'warn' ? 'warning' : 'critical') + '] svg')).toBeTruthy();
    expect(body.children[1]).toBe(banner);
  });
  /** @req FR:reactor/sweep-driver/status.quota */
  it('9: the GitHub quota shows a banner with the reset time and keeps Running', async () => {
    const { dlg, seg } = await open(view({ state: 'waiting', quota: { resetAt: '2026-12-13T12:30:00Z' } } as never));
    expect(dlg.querySelector('.rx-capn')!.textContent).toMatch(/^GitHub rate limit reached\. Resets in \d+ min\./);
    expect(within(seg).getByRole('button', { name: /Running/ })).toBeInTheDocument();
  });
});

describe('the quota detail in the flyout', () => {
  /** @req FR:reactor/sweep-driver/status.quota */
  it('offers a Details link on the banner that opens the host detail', async () => {
    const user = userEvent.setup();
    await page(drive(view({ state: 'waiting', quota: { resetAt: '2026-12-13T12:30:00Z', detail: 'GitHub allows 5,000 reads an hour; 3 are left.' } } as never)));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog', { name: 'Sweep' });
    await user.click(within(dlg.querySelector('.rx-capn') as HTMLElement).getByRole('button', { name: 'Details' }));
    expect(await screen.findByRole('dialog', { name: 'GitHub rate limit' })).toHaveTextContent('3 are left');
  });
});

describe('the session rows in the flyout', () => {
  /** @req FR:reactor/sweep-driver/gauge.popover.sessions.columns */
  it('sizes the repo column to the longest repo name of all rows and keeps names and PR links on one line', async () => {
    const user = userEvent.setup();
    await page(drive(view(), [run('a', { key: 'acme/app#12' }), run('b', { key: 'acme/the-longest-repo#7', backend: 'cloud' })]));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog', { name: 'Sweep' });
    expect((dlg.querySelector('.rx-capbody') as HTMLElement).style.getPropertyValue('--rx-sesw')).toBe('18ch');
    const css = readFileSync(resolve(__dirname, '../src/page.css'), 'utf8');
    expect(css).toMatch(/\.rx-ses \{[^}]*grid-template-columns: var\(--rx-sesw\) minmax\(0, 1fr\)/);
    expect(css).toMatch(/\.rx-sesr \{[^}]*white-space: nowrap/);
    expect(css).toMatch(/\.rx-sesp \{[^}]*flex-wrap: nowrap/);
  });
});

describe('the flyout open', () => {
  /** @req FR:reactor/sweep-driver/gauge.popover.open */
  it('opens while the pointer is over the button and closes when it leaves', async () => {
    const user = userEvent.setup();
    await page();
    await user.hover(await ring());
    expect(await screen.findByRole('dialog', { name: 'Sweep' })).toBeTruthy();
    await user.unhover(await ring());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sweep' })).toBeNull());
  });
  /** @req FR:reactor/sweep-driver/gauge.popover.open */
  it('stays open after a click, when the pointer leaves, until Escape', async () => {
    const user = userEvent.setup();
    await page();
    await user.click(await ring());
    expect(await screen.findByRole('dialog', { name: 'Sweep' })).toBeTruthy();
    await user.unhover(await ring());
    await new Promise((r) => setTimeout(r, 350));
    expect(screen.getByRole('dialog', { name: 'Sweep' })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/gauge.popover.open */
  it('closes on a click outside', async () => {
    const user = userEvent.setup();
    await page();
    await user.click(await ring());
    await screen.findByRole('dialog', { name: 'Sweep' });
    await user.click(document.body);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('the Sweep control in a collapsed or hidden nav', () => {
  const nav = (state: { hidden: boolean; wide: boolean }) => localStorage.setItem('reactor.nav', JSON.stringify(state));
  /** @req FR:reactor/board-page/nav.tools.top */
  it('keeps Sweep, Feedback, and Settings in the collapsed nav', async () => {
    nav({ hidden: false, wide: false });
    await page();
    const rail = await screen.findByRole('navigation', { name: 'Scope' });
    expect(within(rail).getByRole('button', { name: /^Sweep: / })).toBeTruthy();
    expect(within(rail).getByRole('button', { name: 'Settings' })).toBeTruthy();
    expect(within(screen.getByRole('banner')).queryByRole('button', { name: /^Sweep: / })).toBeNull();
  });
  it('moves Sweep, Feedback, and Settings to the top bar when the nav is hidden', async () => {
    nav({ hidden: true, wide: false });
    await page();
    const head = await screen.findByRole('banner');
    expect(within(head).getByRole('button', { name: /^Sweep: / })).toBeTruthy();
    expect(within(head).getByRole('button', { name: 'More' })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Scope' })).toBeNull();
  });
  /** @req FR:reactor/board-page/nav.tools.top */
  it('puts Feedback and Settings, each with an icon, in the More menu', async () => {
    nav({ hidden: true, wide: false });
    const user = userEvent.setup();
    const d = drive();
    (d.host as unknown as Record<string, unknown>).createIssue = vi.fn();
    await page(d);
    await user.click(await screen.findByRole('button', { name: 'More' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Feedback', 'Settings']);
    for (const i of items) expect(i.querySelector('svg')).not.toBeNull();
  });
  /** @req FR:reactor/board-page/nav.tools.top */
  it('keeps them in the rail when the nav is expanded', async () => {
    nav({ hidden: false, wide: true });
    await page();
    expect(within(await screen.findByRole('navigation', { name: 'Scope' })).getByRole('button', { name: /^Sweep: / })).toBeTruthy();
    expect(within(screen.getByRole('banner')).queryByRole('button', { name: 'More' })).toBeNull();
  });
});

describe('the ring glyphs', () => {
  /** @req FR:reactor/sweep-driver/gauge.ring.glyph */
  it.each(['pause'] as const)('sizes the %s glyph to about 40%% of the ring and keeps it clear of the ring stroke', (icon) => {
    const m = glyphFit(icon);
    expect(m.fit).toBeGreaterThanOrEqual(0.34);
    expect(m.fit).toBeLessThanOrEqual(0.46);
    expect(Math.abs(m.cx - 10)).toBeLessThan(0.3);
    expect(m.clear).toBeGreaterThanOrEqual(1.5);
  });
  /** @req FR:reactor/sweep-driver/gauge.ring.glyph */
  it.each([['warning', { state: 'waiting', quota: { resetAt: new Date(Date.now() + 5 * 60000).toISOString() } }], ['critical', { state: 'waiting', quota: { resetAt: new Date(Date.now() + 40 * 60000).toISOString() } }]] as const)('centers the %s status icon in the ring by flex, with no offset', async (tone, over) => {
    await page(drive(view(over as never)));
    const b = await ring();
    const si = b.querySelector(`.rx-ringsi .rx-si[data-tone=${tone}]`) as HTMLElement;
    expect(si).not.toBeNull();
    expect(si.querySelector('svg')).not.toBeNull();
    expect(si.parentElement!.className).toBe('rx-ringsi');
    const css = readFileSync(join(__dirname, '../src/page.css'), 'utf8');
    const rule = css.slice(css.indexOf('.rx-ringsi {'), css.indexOf('}', css.indexOf('.rx-ringsi {')));
    expect(rule).toMatch(/display: flex; align-items: center; justify-content: center/);
    expect(rule).not.toMatch(/margin|translate|top:|bottom:/);
  });
  /** @req FR:reactor/sweep-driver/gauge.ring.glyph */
  it('draws the glyph with its measures on the ring in the nav', async () => {
    await page(drive(view({ state: 'paused' })));
    const g = (await ring()).querySelector('.rx-ring-p') as SVGGElement;
    expect(g.getAttribute('data-icon')).toBe('pause');
    expect(Number(g.getAttribute('data-fit'))).toBeGreaterThan(0.34);
  });
});

describe('the storage limit', () => {
  const open = async (values: Record<string, string> = {}) => {
    const user = userEvent.setup();
    const d = drive();
    const puts: Record<string, string>[] = [];
    d.host.policy = vi.fn(async (next?: Record<string, string>) => { if (next) puts.push(next); return { file: '/x', values: { 'queue.owners': 'acme', ...values }, repos: [] }; }) as never;
    history.replaceState(null, '', '#/settings');
    await page(d);
    const sweep = await screen.findByRole('region', { name: 'Sweep' });
    await user.click(within(sweep).getByRole('button', { name: 'Show limits' }));
    return { user, sweep, puts };
  };
  /** @req FR:reactor/sweep-driver/limits.worktree */
  it('shows the limit in GB with its default of 20 and the reason in the info balloon', async () => {
    const { sweep } = await open();
    const sl = await within(sweep).findByRole('slider', { name: 'Storage limit' });
    expect(sl).toHaveValue('20');
    expect(S.sWorktreeGBInfo).toMatch(/until the PR closes/);
    expect(S.sWorktreeGBInfo).toMatch(/least recently used/);
  });
  /** @req FR:reactor/sweep-driver/limits.worktree */
  it('reads the saved value and saves a whole number of GB from 1 to 5000', async () => {
    const { sweep, puts } = await open({ 'queue.agent.worktreeGB': '40' });
    const sl = await within(sweep).findByRole('slider', { name: 'Storage limit' });
    expect(sl).toHaveValue('40');
    fireEvent.change(sl, { target: { value: '60' } });
    fireEvent.keyUp(sl);
    await waitFor(() => expect(puts).toContainEqual({ 'queue.agent.worktreeGB': '60' }));
  });
  /** @req FR:reactor/sweep-driver/limits.worktree */
  it('names the setting in the Monitoring config list', () => {
    expect(settingName('queue.agent.worktreeGB')).toBe('Storage limit');
  });
});

describe('the state menu runs its items', () => {
  const run = async (start: ReturnType<typeof view>, _state: RegExp, item: string, place: 'flyout' | 'settings' = 'flyout') => {
    const user = userEvent.setup();
    const d = drive(start);
    (d.host as unknown as Record<string, unknown>).stopAndSave = vi.fn(async () => structuredClone(d.s.view));
    if (place === 'settings') history.replaceState(null, '', '#/settings');
    await page(d);
    let seg: HTMLElement;
    if (place === 'flyout') {
      await user.click(await ring());
      seg = (await screen.findByRole('dialog')).querySelector('.rx-aseg') as HTMLElement;
    } else {
      seg = (await screen.findByRole('region', { name: 'Sweep' })).querySelector('.rx-capr') as HTMLElement;
    }
    await user.click(seg.querySelector('.rx-capst') as HTMLElement);
    await user.click(await screen.findByRole('menuitem', { name: new RegExp('^' + item) }));
    return d;
  };
  /** @req FR:reactor/sweep-driver/status.menu */
  it.each([['flyout'], ['settings']] as const)('Pause calls the host in the %s', async (place) => {
    const d = await run(view(), /Running/, 'Pause', place);
    await waitFor(() => expect(d.host.pauseDriver).toHaveBeenCalledWith(true));
  });
  /** @req FR:reactor/sweep-driver/status.menu */
  it.each([['flyout'], ['settings']] as const)('Run now calls the host in the %s', async (place) => {
    const d = await run(view(), /Running/, 'Run now', place);
    await waitFor(() => expect(d.host.sweepNow).toHaveBeenCalled());
  });
  /** @req FR:reactor/sweep-driver/status.menu */
  it.each([['flyout'], ['settings']] as const)('Resume calls the host in the %s', async (place) => {
    const d = await run(view({ state: 'paused' }), /Paused/, 'Resume', place);
    await waitFor(() => expect(d.host.pauseDriver).toHaveBeenCalledWith(false));
  });
  /** @req FR:reactor/sweep-driver/status.menu */
  it.each([['flyout'], ['settings']] as const)('Stop and save calls the host in the %s', async (place) => {
    const d = await run(view(), /Running/, 'Stop and save', place);
    await waitFor(() => expect((d.host as unknown as { stopAndSave: ReturnType<typeof vi.fn> }).stopAndSave).toHaveBeenCalled());
  });
  /** @req FR:reactor/sweep-driver/status.menu */
  it('Start turns Auto-sweep on in the flyout', async () => {
    const d = await run(view({ enabled: false, state: 'off' }), /Disabled/, 'Start');
    await waitFor(() => expect(d.host.policy).toHaveBeenCalledWith(expect.objectContaining({ 'queue.agent.auto': 'true' })));
  });
  /** @req FR:reactor/sweep-driver/status.menu */
  it('Settings in the flyout opens Settings at the Sweep section', async () => {
    await run(view(), /Running/, 'Settings');
    expect(await screen.findByRole('main', { name: 'Settings' })).toBeTruthy();
  });
});

describe('the quit toast', () => {
  const run = async (patch: Record<string, unknown>) => {
    const d = drive(view(patch as never));
    const quitDriver = vi.fn(async () => undefined);
    const drainDriver = vi.fn(async () => undefined);
    (d.host as unknown as Record<string, unknown>).quitDriver = quitDriver;
    (d.host as unknown as Record<string, unknown>).drainDriver = drainDriver;
    await page(d);
    return { quitDriver, drainDriver, bar: await screen.findByTestId('quit-toast') };
  };
  /** @req FR:reactor/sweep-driver/quit.toast */
  it('holds off while the owner types: says so, and Quit and Keep open send now and cancel', async () => {
    const user = userEvent.setup();
    const { quitDriver, bar } = await run({ quit: { stage: 'wait' } });
    expect(bar).toHaveTextContent("Waiting while you type. Reactor quits when you stop.");
    expect(bar).toHaveAttribute('data-stage', 'wait');
    await user.click(within(bar).getByRole('button', { name: 'Quit' }));
    expect(quitDriver).toHaveBeenCalledWith('now');
    await user.click(within(bar).getByRole('button', { name: 'Keep open' }));
    expect(quitDriver).toHaveBeenCalledWith('cancel');
  });
  /** @req FR:reactor/sweep-driver/quit.toast */
  it('counts down: names the seconds, and Cancel and Wait 1 min send cancel and snooze', async () => {
    const user = userEvent.setup();
    const { quitDriver, bar } = await run({ quit: { stage: 'countdown', left: 7 } });
    expect(bar).toHaveTextContent('Quitting in 7 seconds');
    expect(bar.closest('[role=alert]')).not.toBeNull();
    await user.click(within(bar).getByRole('button', { name: 'Cancel' }));
    expect(quitDriver).toHaveBeenCalledWith('cancel');
    await user.click(within(bar).getByRole('button', { name: 'Wait 1 min' }));
    expect(quitDriver).toHaveBeenCalledWith('snooze');
  });
  /** @req FR:reactor/sweep-driver/quit.toast */
  it('drains: says how many sessions it waits for, and Cancel ends the wait', async () => {
    const user = userEvent.setup();
    const { drainDriver, bar } = await run({ draining: { left: 2 } });
    expect(bar).toHaveTextContent('Quitting after 2 sessions finish');
    expect(bar).toHaveAttribute('data-stage', 'drain');
    await user.click(within(bar).getByRole('button', { name: 'Cancel' }));
    expect(drainDriver).toHaveBeenCalledWith(false);
  });
  /** @req FR:reactor/sweep-driver/quit.toast */
  it('drains: names the sessions it waits for, three at most, then +n', async () => {
    const on = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `acme/app#${i + 1}`, kind: 'review' }));
    const two = await run({ draining: { left: 2, on: on(2) } });
    expect(two.bar).toHaveTextContent('Quitting after app 1, app 2 finish');
    cleanup();
    const five = await run({ draining: { left: 5, on: on(5) } });
    expect(five.bar).toHaveTextContent('Quitting after app 1, app 2, app 3 +2 finish');
    cleanup();
    const one = await run({ draining: { left: 1, on: on(1) } });
    expect(one.bar).toHaveTextContent('Quitting after app 1 finishes');
  });
  /** @req FR:reactor/sweep-driver/quit.toast */
  it('drains: names a session with the alias of Reactor for its repo, as the chat and notices do', async () => {
    const d = drive(view({ draining: { left: 1, on: [{ key: 'acme/app#36', kind: 'review' }] } } as never));
    const r = rig([mk(1, 'review')], {}, { names: { 'acme/app': 'FH API' } }, d.host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const bar = await screen.findByTestId('quit-toast');
    expect(bar).toHaveTextContent('Quitting after FH API 36 finishes');
    expect(bar).not.toHaveTextContent('acme');
  });
  /** @req FR:reactor/sweep-driver/quit.local */
  it('shows Quitting… at once on the quit signal of the shell, dims the page, and says it again on a click, before the host answers', async () => {
    const d = drive(view());
    let fire: () => void = () => undefined;
    (d.host as unknown as Record<string, unknown>).onQuitting = (fn: () => void) => { fire = fn; return () => undefined; };
    const user = userEvent.setup();
    await page(d);
    expect(screen.queryByTestId('quit-dim')).toBeNull();
    act(() => fire());
    const dim = screen.getByTestId('quit-dim');
    expect(dim).toHaveTextContent('Quitting…');
    expect(dim).toHaveAttribute('role', 'status');
    await user.click(dim);
    expect(dim).toHaveAttribute('data-ack', '1');
    expect(dim).toHaveTextContent('Quitting…');
  });
  /** @req FR:reactor/sweep-driver/quit.local.status */
  it('shows the latest status line of the shell under Quitting…, and keeps waiting past 5 seconds once a line has come', async () => {
    {
      const d = drive(view());
      let fire: () => void = () => undefined;
      let say: (t: string) => void = () => undefined;
      (d.host as unknown as Record<string, unknown>).onQuitting = (fn: () => void) => { fire = fn; return () => undefined; };
      (d.host as unknown as Record<string, unknown>).onQuitStatus = (fn: (t: string) => void) => { say = fn; return () => undefined; };
      await page(d);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      act(() => fire());
      act(() => say('Saving your work. 7 sessions keep working.'));
      expect(screen.getByTestId('quit-dim')).toHaveTextContent('Saving your work. 7 sessions keep working.');
      act(() => { vi.advanceTimersByTime(8000); });
      expect(screen.getByTestId('quit-dim')).toBeInTheDocument();
      act(() => say('Closing Reactor.'));
      expect(screen.getByTestId('quit-dim')).toHaveTextContent('Closing Reactor.');
    }
  });
  /** @req FR:reactor/sweep-driver/quit.local */
  it('hands over to the toast of the host, and drops the dim, once the host says how it quits', async () => {
    const d = drive(view());
    let fire: () => void = () => undefined;
    (d.host as unknown as Record<string, unknown>).onQuitting = (fn: () => void) => { fire = fn; return () => undefined; };
    (d.host as unknown as Record<string, unknown>).quitDriver = vi.fn(async () => undefined);
    (d.host as unknown as Record<string, unknown>).drainDriver = vi.fn(async () => undefined);
    await page(d);
    act(() => fire());
    const card = screen.getByTestId('quit-card');
    expect(card).toHaveTextContent('Quitting');
    expect(card.querySelector('.fui-Spinner')).not.toBeNull();
    d.s.view = view({ draining: { left: 2 } } as never);
    act(() => { d.s.listeners.forEach((l) => l()); });
    const bar = await screen.findByTestId('quit-toast');
    await waitFor(() => expect(bar).toHaveTextContent('Quitting after 2 sessions finish'));
    expect(screen.queryByTestId('quit-dim')).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/quit.toast */
  it('drains: Quit now ends the wait and quits at once', async () => {
    const user = userEvent.setup();
    const { bar, quitDriver } = await run({ draining: { left: 2 } });
    await user.click(within(bar).getByRole('button', { name: 'Quit now' }));
    expect(quitDriver).toHaveBeenCalledWith('now');
  });
  /** @req FR:reactor/sweep-driver/quit.toast */
  it('says one in the singular, shows one toast at a time, and never shows 0 sessions', async () => {
    const one = await run({ draining: { left: 1 } });
    expect(one.bar).toHaveTextContent('Quitting after 1 session finishes');
    cleanup();
    const both = await run({ draining: { left: 3 }, quit: { stage: 'countdown', left: 1 } });
    expect(screen.getAllByTestId('quit-toast')).toHaveLength(1);
    expect(both.bar).toHaveTextContent('Quitting in 1 second');
    cleanup();
    await page(drive(view({ draining: { left: 0 } } as never)));
    expect(screen.queryByTestId('quit-toast')).toBeNull();
    expect(screen.queryByText(/0 sessions/)).toBeNull();
    cleanup();
    await page(drive(view()));
    expect(screen.queryByTestId('quit-toast')).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/quit.toast */
  it('updates in place as the stage changes, with no banner above the board', async () => {
    const d = drive(view({ draining: { left: 2 } } as never));
    await page(d);
    expect(await screen.findByTestId('quit-toast')).toHaveTextContent('Quitting after 2 sessions finish');
    expect(document.querySelector('[data-testid=drain-banner]')).toBeNull();
    expect(document.querySelector('.rx-main .rx-banner')).toBeNull();
  });
});

describe('the quit toast look', () => {
  /** @req FR:reactor/sweep-driver/quit.toast */
  it('is solid critical, raised, 16px text, with primary-style buttons and a layer above the other flyouts', () => {
    const css = readFileSync(`${__dirname}/../src/notify.css`, 'utf8');
    expect(css).toMatch(/\.rx-pin \{[^}]*background: var\(--gen-color-status-error-fg\)/);
    expect(css).toMatch(/\.rx-pin \{[^}]*box-shadow: var\(--gen-elevation-shadow28\)/);
    expect(css).toMatch(/\.rx-pin \{[^}]*font-size: var\(--gen-type-body2-size\)/);
    expect(css).toMatch(/\.rx-pin \.fui-Button \{[^}]*background: var\(--gen-color-text-on-brand\)/);
    expect(css).toMatch(/\.rx-ntoast \{ z-index: 1100; \}/);
  });
  /** @req FR:reactor/sweep-driver/quit.toast */
  it('marks the toast critical with a large icon and primary buttons', async () => {
    const d = drive(view({ quit: { stage: 'wait' } } as never));
    (d.host as unknown as Record<string, unknown>).quitDriver = vi.fn(async () => undefined);
    await page(d);
    const bar = await screen.findByTestId('quit-toast');
    expect(bar).toHaveAttribute('data-kind', 'error');
    expect(bar.querySelector('.rx-nico svg')).toBeTruthy();
    for (const b of within(bar).getAllByRole('button')) expect(b).toHaveAttribute('data-appearance', 'primary');
  });
});

describe('the queue of the host', () => {
  const mon = () => screen.findByRole('main', { name: 'Monitoring' });
  const withUsage = (d: ReturnType<typeof drive>) => ({ ...d, host: { ...d.host, driverUsage: vi.fn(async () => ({ ok: true, mem: [], cpu: [], servers: { reactor: 0, other: 0 }, sessions: { reactor: 0, other: 0 } })) } });
  const queue = (over: Record<string, unknown> = {}) => ({
    at: new Date(NOW).toISOString(),
    totals: { inProgress: 1, pending: 5, total: 6 },
    counts: { running: 1, runningAi: 1, queuedRequests: 2, worklist: 3, parked: 1, groups: {} },
    items: [
      { key: 'acme/app#1', kind: 'review', source: 'request', state: 'waiting', why: 'waits for a free session' },
      { key: 'acme/app#7', kind: 'sweep', source: 'worklist', state: 'waiting', why: 'parked until the PR changes' },
    ],
    sweepActive: [{ key: 'acme/app#3', reactorRun: true }, { key: 'acme/app#9', reactorRun: false, agent: 'desktop' }],
    ...over,
  });
  /** @req FR:reactor/sweep-driver/monitor.queued.why */
  it('shows the reason a request waits and the counts in Queued for AI', async () => {
    history.replaceState(null, '', '#/monitoring/activity');
    const d = withUsage(drive(view({ queue: queue(), parked: [{ key: 'acme/app#7', at: new Date(NOW).toISOString(), retryAt: new Date(NOW + 600000).toISOString(), error: 'rate limited' }] } as never)));
    const saved = { actions: [{ key: 'acme/app#1', kind: 'review', at: new Date(NOW - 60_000).toISOString() }], comments: [] };
    const host = { ...d.host, actions: vi.fn(async () => structuredClone(saved)), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) };
    await page({ ...d, host });
    const q = await within(await mon()).findByRole('region', { name: 'Queued for AI' });
    expect(await within(q).findByText('waits for a free session')).toBeTruthy();
    expect(within(q).getAllByRole('columnheader').map((h) => h.textContent)).toContain('Why queued');
    // The summary sums the list: the queued rows and the Auto-sweep line, then the retrying later rows. @req FR:reactor/sweep-driver/monitor.queued.canonical
    expect(q.textContent).toContain('1 queued · 1 retrying later');
    expect(within(q).getByText('Retrying later')).toBeTruthy();
    expect(within(q).getByText('rate limited')).toBeTruthy();
    expect(q.textContent).not.toContain('running');
    expect(q.textContent).toContain('Why waiting'.replace('waiting', 'queued'));
  });
});

describe('board states are not queued work', () => {
  /** @req FR:reactor/sweep-driver/board.states.label */
  it('names the board groups as states and the status checks as their own group', () => {
    expect(S.group_unreviewed).toBe('Pending AI review');
    expect(S['group_my-wip']).toBe('🚧 My WIP');
    for (const k of ['group_unreviewed'] as const) expect(S[k]).not.toMatch(/in progress|queued/i);
    expect(S.capChecks).toBe('Checking PRs');
  });
});

describe('Queued for AI subgroups', () => {
  const q = (sub: string, why?: string) => ({ queued: { sub, ...(why ? { why } : {}) } }) as never;
  // The info balloon of a subgroup: its own one-line description.
  /** @req FR:reactor/board-page/open.groups.pending.subs */
  it('orders the rows into Running now, Reviews, Updates, and Refreshing PR status, each with an info balloon, and hides an empty one', async () => {
    history.replaceState(null, '', '#/');
    const rows = [mk(2, 'pending', q('running')), mk(3, 'pending', q('update')), mk(4, 'pending', q('review')), mk(5, 'pending', q('checking'))];
    const r = rig(rows, { open: { pending: true } }, {}, drive().host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const sec = await screen.findByRole('region', { name: /Queued for AI/ });
    const subs = [...sec.querySelectorAll('section[data-sub]')];
    expect(subs.map((s) => s.getAttribute('aria-label'))).toEqual(['Running now', 'Reviews', 'Updates', 'Refreshing PR status']);
    for (const k of ['review', 'update', 'checking'] as const) expect((S as Record<string, string>)[`qdesc_${k}`]!.split(/\s+/).length).toBeLessThan(15);
    expect(S.qdesc_review).toBe('The AI reviews each PR when a session is free.');
    expect(S.qdesc_checking).toBe('Reactor re-reads each PR to decide what is next. No AI session.');
    expect(within(subs[1] as HTMLElement).getByRole('button', { name: 'About this group' })).toBeTruthy();
    const user = userEvent.setup();
    const folded = within(subs[2] as HTMLElement).getByRole('button', { name: /Updates/ });
    expect(folded).toHaveAttribute('aria-expanded', 'true');
    await user.click(folded);
    expect(folded).toHaveAttribute('aria-expanded', 'false');
  });
  /** @req FR:reactor/board-page/open.rows.queued.tags */
  it('tags a queued row with who asked, the Autopilot mark, and its place in the order for Reviews and Updates only', async () => {
    history.replaceState(null, '', '#/');
    const rows = [
      mk(1, 'pending', { queued: { sub: 'review', rank: 1, origin: 'asked' } } as never),
      mk(2, 'pending', { queued: { sub: 'update', rank: 2, origin: 'auto', autopilot: true, approved: true } } as never),
      mk(3, 'pending', { queued: { sub: 'update', rank: 3, origin: 'auto', autopilot: true, approved: false } } as never),
      mk(4, 'pending', { queued: { sub: 'checking', origin: 'auto' } } as never),
    ];
    const r = rig(rows, { open: { pending: true } }, {}, drive().host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const rowOf = (n: number) => document.querySelector(`li[data-key="acme/app#${n}"]`) as HTMLElement;
    expect(rowOf(1)).toHaveTextContent('Running next');
    expect(rowOf(1).querySelector('.rx-rank')!.textContent).toBe('#1');
    expect(rowOf(2)).toHaveTextContent('Found by Auto-sweep');
    expect(rowOf(2)).toHaveTextContent('Autopilot approved');
    expect(rowOf(3)).toHaveTextContent('Waiting for approval');
    expect(rowOf(3).querySelector('.rx-rank')!.textContent).toBe('#3');
    expect(rowOf(4).querySelector('.rx-rank')).toBeNull();
    expect([...document.querySelectorAll('section[data-group-id="pending:update"] li[data-key]')].map((l) => l.getAttribute('data-key'))).toEqual(['acme/app#2', 'acme/app#3']);
  });
  /** @req FR:reactor/sweep-driver/gauge.popover.queue */
  it('lists the next three by rank under the Queue line of the flyout', async () => {
    history.replaceState(null, '', '#/');
    const user = userEvent.setup();
    const items = [4, 2, 5, 1, 3].map((n) => ({ key: `acme/app#${n}`, kind: 'review', source: 'request', state: 'waiting', rank: n }));
    const v = view({ queue: { at: new Date(NOW).toISOString(), totals: { inProgress: 0, pending: 5, total: 5 }, counts: { running: 0, runningAi: 0, queuedRequests: 0, worklist: 0, parked: 0, groups: {} }, items, sweepActive: [] } } as never);
    const r = rig([mk(1, 'approval')], {}, {}, drive(v).host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(await ring());
    const q = within(await screen.findByRole('dialog')).getByRole('region', { name: 'Queue' });
    expect([...q.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['1 app 1', '2 app 2', '3 app 3']);
  });
  /** @req FR:reactor/board-page/open.groups.pending.wip */
  it('shows the WIP note on a WIP row', async () => {
    history.replaceState(null, '', '#/');
    const r = rig([mk(1, 'my-wip', { wipNote: 'WIP label, no Reactor run' } as never)], { open: { 'my-wip': true } }, {}, drive().host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    expect(await screen.findByText('WIP label, no Reactor run')).toBeTruthy();
  });
  /** @req FR:reactor/board-page/state.queue.follow */
  it('reads the queue again when the queue time of the driver changes', async () => {
    history.replaceState(null, '', '#/');
    const d = drive(view({ queue: { at: 'a', counts: { running: 0, runningAi: 0, queuedRequests: 0, worklist: 0, parked: 0, groups: {} }, items: [], sweepActive: [] } } as never));
    const r = rig([mk(1, 'review')], {}, {}, d.host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const n = (r.h.queue as ReturnType<typeof vi.fn>).mock.calls.length;
    d.s.view = { ...d.s.view, queue: { ...(d.s.view as never as { queue: object }).queue, at: 'b' } } as never;
    act(() => d.s.listeners.forEach((f) => f()));
    await waitFor(() => expect((r.h.queue as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(n));
  });
});

describe('WIP group age', () => {
  const day = 86_400_000;
  const iso = (ms: number) => new Date(NOW - ms).toISOString();
  /** @req FR:reactor/board-page/open.groups.wip.age */
  it('shows the label age on each WIP row, flags a label over 24 hours, and counts the stale rows in the header', async () => {
    history.replaceState(null, '', '#/');
    const rows = [mk(1, 'my-wip', { wip: true, wipAt: iso(3 * day) } as never), mk(2, 'my-wip', { wip: true, wipAt: iso(2 * 3600_000) } as never)];
    const r = rig(rows, { open: { 'my-wip': true } }, {}, drive().host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const sec = await screen.findByRole('region', { name: /My WIP/ });
    const chips = [...sec.querySelectorAll('.rx-wip')];
    expect(chips.map((c) => c.textContent)).toEqual(['WIP 3d', 'WIP 2h']);
    expect(chips.map((c) => c.getAttribute('data-stale'))).toEqual(['true', null]);
    expect(sec.querySelector('.rx-gt')!.textContent).toContain('1 stale');
    expect(sec.querySelector('.rx-gc')).toHaveTextContent('2');
  });
  it('shows no stale note when no label is over 24 hours', async () => {
    history.replaceState(null, '', '#/');
    const r = rig([mk(1, 'my-wip', { wip: true, wipAt: iso(3600_000) } as never)], { open: { 'my-wip': true } }, {}, drive().host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const sec = await screen.findByRole('region', { name: /My WIP/ });
    expect(sec.querySelector('.rx-gt')!.textContent).not.toContain('stale');
  });
});

describe('the sections of the Sweep flyout share one border', () => {
  const css = readFileSync(join(process.cwd(), 'src/page.css'), 'utf8');
  const rules = (sel: string) => css.split('\n').filter((l) => l.startsWith(sel));
  /** @req FR:reactor/sweep-driver/gauge.popover.borders */
  it('draws one 1px divider between adjacent sections, with no margin gap and no second border', () => {
    expect(rules('.rx-sesb + .rx-sesb').join('')).toMatch(/border-block-start: 1px solid/);
    expect(rules('.rx-sesb + .rx-kpib').join('') + rules('.rx-kpib {').join('') + rules('.rx-kpib { border').join('')).toMatch(/border-block-start: 1px solid/);
    for (const sel of ['.rx-srvs {', '.rx-sesq {', '.rx-kpib { border']) {
      const r = rules(sel).join('');
      expect(r).not.toMatch(/margin/);
      expect(r).not.toMatch(/border-block-end|border-block:|border-bottom/);
    }
    expect(rules('.rx-sesb:last-child').join('')).toBe('');
  });
});

describe('the Queue line and one set of totals', () => {
  const totals = { at: new Date(NOW).toISOString(), totals: { inProgress: 3, pending: 27, total: 30 }, counts: { running: 3, runningAi: 3, queuedRequests: 7, worklist: 20, parked: 0, groups: {} }, items: [], sweepActive: [] };
  /** @req FR:reactor/sweep-driver/gauge.popover.queue */
  it('shows the pending count on the Queue line, right-aligned, and the same totals in the nav count and in Monitoring', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/');
    const v = view({ queue: totals, flyout: { nav: { active: 3, queued: 27 } } } as never);
    expect(railText(v, 3)).toBe('3 + 27');
    const d = drive(v);
    const r = rig([mk(1, 'review')], {}, {}, { ...d.host, driverUsage: vi.fn(async () => ({ ok: true, mem: [], cpu: [], servers: { reactor: 0, other: 0 }, sessions: { reactor: 0, other: 0 } })) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    const q = within(dlg).getByRole('region', { name: 'Queue' });
    expect(q.textContent).toBe('Queue27');
    expect(q.querySelector('.rx-m')?.textContent).toBe('27');
    await user.click(within(dlg).getByRole('button', { name: 'Open Monitoring' }));
    history.replaceState(null, '', '#/monitoring/activity');
    expect(queueTotals(v, 3)).toEqual({ running: 3, queued: 27, parked: 0 });
  });
  it('reads the totals of the host queue when the host sends no nav counts', () => {
    const v = view({ queue: totals } as never);
    expect(railText(v, 0)).toBe('3 + 27');
    expect(queueTotals(v, 0)).toEqual({ running: 3, queued: 27, parked: 0 });
  });
  /** @req FR:reactor/sweep-driver/monitor.queued.why */
  it('shows the same numbers in Monitoring', async () => {
    history.replaceState(null, '', '#/monitoring/activity');
    const d = drive(view({ queue: totals, flyout: { nav: { active: 3, queued: 27 } } } as never));
    await page({ ...d, host: { ...d.host, driverUsage: vi.fn(async () => ({ ok: true, mem: [], cpu: [], servers: { reactor: 0, other: 0 }, sessions: { reactor: 0, other: 0 } })) } as never });
    const q = await within(await screen.findByRole('main', { name: 'Monitoring' })).findByRole('region', { name: 'Queued for AI' });
    expect(q.textContent).toContain('0 queued · 0 retrying later');
  });
  /** @req FR:reactor/sweep-driver/servers.context
   *  @req FR:reactor/sweep-driver/servers.stop */
  it('shows the kind and port of a server in its flyout row, with Stop only for one Reactor started', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/');
    const live = mk(9, 'live-active', { server: 'http://localhost:4100', steps: ['a'] }, { repo: 'acme/web', title: 'Add search' });
    const d = drive(view({ servers: [{ pid: 77, command: 'node dev', port: 4100, owner: 'reactor', cpu: 0, memMB: 1, startedAt: new Date(NOW).toISOString(), key: 'acme/web#9', repo: 'acme/web', number: 9, kind: 'live', url: 'http://localhost:4100', stoppable: true }] } as never));
    const stopServer = vi.fn(async () => ({ ok: true }));
    const r = rig([live], {}, {}, { ...d.host, stopServer } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(await ring());
    const srv = within(await screen.findByRole('dialog')).getByRole('region', { name: 'Servers' });
    expect(srv.textContent).toContain('Live test');
    expect(srv.textContent).toContain(':4100');
    await user.click(within(srv).getByRole('button', { name: /Stop the server/ }));
    await user.click(await screen.findByTestId('confirm-go'));
    await waitFor(() => expect(stopServer).toHaveBeenCalledWith(77));
  });
  /** @req FR:reactor/sweep-driver/gauge.popover.tori */
  it('lists the PRs Tori fixes in the flyout only, hides the section when none, and changes nothing in the list', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/');
    const fixing = mk(9, 'review', { tori: { state: 'fixing', since: '2026-12-24T00:00:00Z', what: 'Rebuilding the queue' } } as never, { repo: 'acme/web' });
    const r = rig([fixing, mk(1, 'review')], {}, {}, drive(view()).host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const list = document.querySelector('.rx-groups')!.textContent;
    expect(list).not.toMatch(/Tori/);
    await user.click(await ring());
    const tori = within(await screen.findByRole('dialog')).getByRole('region', { name: 'Tori' });
    expect(tori.querySelector('.rx-sesh')!.textContent).toContain('1');
    expect(tori.textContent).toContain('web 9: Rebuilding the queue');
    expect(tori.querySelectorAll('li')).toHaveLength(1);
  });
  it('shows no Tori section when no PR is being fixed', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/');
    const r = rig([mk(1, 'review')], {}, {}, drive(view()).host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(await ring());
    expect(within(await screen.findByRole('dialog')).queryByRole('region', { name: 'Tori' })).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/gauge.popover.servers.open */
  it('opens Monitoring at the Activity tab from the Servers section', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/');
    const live = mk(9, 'live-active', { server: 'http://localhost:4100', steps: ['a'] }, { repo: 'acme/web', title: 'Add search' });
    const d = drive(view());
    const r = rig([live], {}, {}, { ...d.host, driverUsage: vi.fn(async () => ({ ok: true, mem: [], cpu: [], servers: { reactor: 0, other: 0 }, sessions: { reactor: 0, other: 0 } })) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(await ring());
    const srv = within(await screen.findByRole('dialog')).getByRole('region', { name: 'Servers' });
    const chev = within(srv).getAllByRole('button', { name: 'Open servers in Monitoring' }).find((b) => b.closest('li.rx-srv'))!;
    expect(chev.closest('li.rx-srv')).not.toBeNull();
    expect(srv.querySelector('.rx-sesh')!.querySelector('button')).toHaveClass('rx-sesht');
    expect(chev.parentElement!.previousElementSibling!.previousElementSibling!.className).toContain('rx-srvn');
    await user.click(chev);
    expect(location.hash).toBe('#/monitoring/activity');
    expect(await screen.findByRole('main', { name: 'Monitoring' })).toBeTruthy();
  });
});

describe('the counts of Queued for AI', () => {
  const at = new Date(NOW).toISOString();
  const queue = { at, totals: { inProgress: 3, pending: 4, total: 7 }, counts: { running: 3, runningAi: 0, queuedRequests: 0, worklist: 0, parked: 0, groups: {} }, items: [], sweepActive: [] };
  const rows = () => [...[1, 2, 3].map((n) => mk(n, 'pending', { queued: { sub: 'running' } } as never)), ...[4, 5, 6, 7].map((n) => mk(n, 'pending', { queued: { sub: 'checking' } } as never))];
  /** @req FR:reactor/board-page/open.groups.pending.counts */
  it('reads the header count from the same totals as the nav, the flyout, and Monitoring', async () => {
    history.replaceState(null, '', '#/');
    const v = view({ queue, flyout: { nav: { active: 3, queued: 4 } } } as never);
    const d = drive(v);
    const r = rig(rows(), { open: { pending: true } }, {}, d.host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const head = (await screen.findAllByRole('button')).find((b) => b.getAttribute('data-group') === 'pending')!;
    const tt = queueTotals(v, 0);
    expect(head.querySelector('.rx-gc')!.textContent).toBe(String(tt.running + tt.queued));
    expect(document.querySelector('section[data-group-id="pending:checking"] .rx-gc')!.textContent).toBe('4');
  });
  /** @req FR:reactor/sweep-driver/rebuild */
  it('lists the Auto-sweep menu in order, with Settings last, and Refresh all PRs asks first', async () => {
    history.replaceState(null, '', '#/');
    const user = userEvent.setup();
    const rebuild = vi.fn(async () => view());
    const d = drive();
    const r = rig([mk(1, 'approval')], {}, {}, { ...d.host, rebuildQueue: rebuild } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: /Auto-sweep: Running. Open menu/ }));
    const items = (await screen.findAllByRole('menuitem')).map((i) => i.textContent);
    expect(items.slice(0, 2)).toEqual(['Run now', 'Refresh all PRs']);
    expect(items.at(-1)).not.toBe('Refresh all PRs');
    await user.click(await screen.findByRole('menuitem', { name: 'Refresh all PRs' }));
    expect(await screen.findByTestId('confirm')).toHaveTextContent('Clears the PRs set to Retrying later and reads every PR from GitHub once. Requests and runs stay.');
    await user.click(screen.getByTestId('confirm-go'));
    await waitFor(() => expect(rebuild).toHaveBeenCalled());
  });
  /** @req FR:reactor/board-page/open.groups.pending.counts */
  it('counts every row of a subgroup and shows no watching note', async () => {
    history.replaceState(null, '', '#/');
    const rows = [mk(1, 'pending', { queued: { sub: 'update' } } as never), mk(2, 'pending', { queued: { sub: 'update' } } as never), mk(3, 'pending', { queued: { sub: 'review' } } as never)];
    const d = drive(view({ queue: { at: new Date(NOW).toISOString(), totals: { inProgress: 0, pending: 2, total: 2 }, counts: { running: 0, runningAi: 0, queuedRequests: 0, worklist: 0, parked: 0, groups: {} }, items: [], sweepActive: [] } } as never));
    const r = rig(rows, { open: { pending: true, 'pending:update': true } }, {}, d.host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const sub = document.querySelector('section[data-group-id="pending:update"]')!;
    expect(sub.querySelector('.rx-gc')!.textContent).toBe('2');
    expect(sub.textContent).not.toContain('watching');
  });
  /** @req FR:reactor/board-page/open.groups.pending.counts.filtered */
  it('counts Queued for AI from the rows in view when a repo is filtered, not from the totals of every repo', async () => {
    history.replaceState(null, '', '#/');
    const rows = [mk(1, 'pending', { queued: { sub: 'update' } } as never), mk(2, 'pending', { queued: { sub: 'review' } } as never), mk(3, 'pending', { queued: { sub: 'update' } } as never, { repo: 'acme/api' })];
    const d = drive(view({ queue: { at: new Date(NOW).toISOString(), totals: { inProgress: 0, pending: 3, total: 3 }, counts: { running: 0, runningAi: 0, queuedRequests: 0, worklist: 0, parked: 0, groups: {} }, items: [], sweepActive: [] } } as never));
    const r = rig(rows, { open: { pending: true }, repos: ['acme/app'] } as never, {}, d.host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const head = document.querySelector('section[data-group-id="pending"] > h2 .rx-gc')!;
    expect(head.textContent).toBe('2');
    expect(document.querySelectorAll('section[data-group-id="pending"] li.rx-row')).toHaveLength(2);
  });
});

describe('the badge of the collapsed Sweep button', () => {
  /** @req FR:reactor/sweep-driver/gauge.tip.count */
  it('shows the active number alone, else the queued number in the warning tone, else nothing', () => {
    const nav = (active: number, queued: number) => view({ flyout: { nav: { active, queued } } } as never);
    expect(badgeOf(nav(3, 27))).toEqual({ text: '3', warn: false });
    expect(badgeOf(nav(0, 4))).toEqual({ text: '4', warn: true });
    expect(badgeOf(nav(0, 0))).toEqual({ text: '', warn: false });
    expect(railText(nav(3, 27), 0)).toBe('3 + 27');
  });
});

// @req FR:reactor/sweep-driver/status.banner
describe('the Sweep status banner', () => {
  const OPEN = async (v: DriverView) => { const user = userEvent.setup(); await page(drive(v)); await user.click(await ring()); return { user, dlg: await screen.findByRole('dialog') }; };
  // @req FR:reactor/sweep-driver/status.banner.cause
  it('says no network in red with no action, never the vague systemic cause', async () => {
    const { dlg } = await OPEN(view({ state: 'waiting', hold: 'cause', reason: 'No network. Reactor tries again when it is back.', holdCause: { code: 'network', text: 'x' } } as never));
    const b = dlg.querySelector('.rx-sb') as HTMLElement;
    expect(b.getAttribute('data-tone')).toBe('critical');
    expect(b.textContent).toBe('No network. Reactor tries again when it is back.');
    expect(within(b).queryByRole('button')).toBeNull();
    expect(dlg.textContent).not.toMatch(/systemic/i);
  });
  // @req FR:reactor/sweep-driver/status.banner.cta
  it('offers Resume in the paused banner', async () => {
    const { user, dlg } = await OPEN(view({ state: 'paused', pausedBy: 'owner' }));
    const b = dlg.querySelector('.rx-sb') as HTMLElement;
    expect(b.getAttribute('data-tone')).toBe('warn');
    expect(within(b).getByRole('button', { name: 'Resume' })).toBeInTheDocument();
    await user.click(within(b).getByRole('button', { name: 'Resume' }));
  });
  // @req FR:reactor/sweep-driver/status.banner.disk
  // @req FR:reactor/sweep-driver/status.banner.more
  it('shows the most severe cause, offers +N more with the rest, and opens storage for a full disk', async () => {
    const { user, dlg } = await OPEN(view({ state: 'paused', pausedBy: 'owner', workspace: { root: '~', worktrees: 0, branches: 0, diskMB: 0, volume: { usedMB: 98, totalMB: 100 } } } as never));
    const b = dlg.querySelector('.rx-sb') as HTMLElement;
    expect(b.getAttribute('data-tone')).toBe('critical');
    expect(b.textContent).toContain('Disk almost full.');
    expect(within(b).getByRole('button', { name: 'Open storage' })).toBeInTheDocument();
    await user.click(within(b).getByRole('button', { name: '+1 more' }));
    expect(await screen.findByText('Paused.')).toBeInTheDocument();
  });
  // @req FR:reactor/sweep-driver/status.banner.target
  it('opens Monitoring at the System tab and lights the disk tile from the flyout', async () => {
    const { user, dlg } = await OPEN(view({ state: 'running', workspace: { root: '~', worktrees: 0, branches: 0, diskMB: 0, volume: { usedMB: 95, totalMB: 100 } } } as never));
    await user.click(within(dlg.querySelector('.rx-sb') as HTMLElement).getByRole('button', { name: 'Open storage' }));
    const main = await screen.findByRole('main', { name: 'Monitoring' });
    expect(within(main).getByRole('tab', { name: 'System', selected: true })).toBeInTheDocument();
    expect(main.querySelector('[data-tile="system-disk"]')?.getAttribute('data-hl')).toBe('on');
  });
  // @req FR:reactor/sweep-driver/status.banner.icon
  it('keeps the reason out of the state menu, and shows no warning icon in the state control of the flyout, whose banner says it', async () => {
    const { user, dlg } = await OPEN(view({ state: 'running', workspace: { root: '~', worktrees: 0, branches: 0, diskMB: 0, volume: { usedMB: 92, totalMB: 100 } } } as never));
    const row = dlg.querySelector('.rx-caph') as HTMLElement;
    expect(row.querySelector('.rx-causeb')).toBeNull();
    expect(row.querySelector('.rx-si')).toBeNull();
    await user.click(row.querySelector('.rx-capst') as HTMLElement);
    expect(within(await screen.findByRole('menu')).queryByText('Disk almost full.')).toBeNull();
    expect(within(dlg.querySelector('.rx-capn') as HTMLElement).getByText('Disk almost full.')).toBeInTheDocument();
  });
  // @req FR:reactor/sweep-driver/status.banner
  it('keeps the banner icon at its size so the text sits tight beside it', () => {
    const css = readFileSync(join(__dirname, '../src/page.css'), 'utf8');
    expect(css).toMatch(/\.rx-capn > \.rx-si \{ flex: none;/);
  });
  // @req FR:reactor/sweep-driver/status.banner.menu
  it('says the same reason on the state button', async () => {
    await page(drive(view({ state: 'waiting', holdCause: { code: 'network', text: 'x' }, reason: 'No network. Reactor tries again when it is back.' } as never)));
    expect((await ring()).getAttribute('aria-label')).toMatch(/No network/);
  });
});

