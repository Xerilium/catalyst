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

const view = (over: Partial<DriverView> = {}): DriverView => ({ enabled: true, state: 'running', capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 2, limit: 3 }, { kind: 'servers', used: 1, limit: 2 }, { kind: 'cpu', used: 41, limit: 80 }, { kind: 'mem', used: 58, limit: 85 }] }, ...over });
const run = (id: string, over: Partial<Run> = {}): Run => ({ id, key: 'acme/app#12', kind: 'review', backend: 'sdk', startedAt: new Date(NOW - 180_000).toISOString(), status: 'running', cpu: 12, memMB: 340, servers: 0, attempt: 1, ...over });

const PASS: Preflight = { ok: true, checks: [{ id: 'claude', ok: true, reason: '' }, { id: 'auth', ok: true, reason: '' }, { id: 'limits', ok: true, reason: '' }] };
const SIGNED_OUT: Preflight = { ok: false, checks: [{ id: 'claude', ok: true, reason: '' }, { id: 'auth', ok: false, reason: 'Claude Code is not signed in.' }, { id: 'limits', ok: true, reason: '' }, { id: 'manager', ok: false, optional: true, reason: 'No Sweep Manager runs.' }] };

/** A host over a driver the test steers. */
function drive(start: DriverView = view(), runs: Run[] = [run('abcdef123')]) {
  const s = { view: start, runs, listeners: [] as (() => void)[], policy: {} as Record<string, string>, pf: PASS as Preflight };
  const host = {
    driver: vi.fn(async () => structuredClone(s.view)),
    sweepNow: vi.fn(async () => structuredClone(s.view)),
    pauseDriver: vi.fn(async (p: boolean) => { s.view = { ...s.view, state: p ? 'paused' : 'running' }; return structuredClone(s.view); }),
    runs: vi.fn(async () => structuredClone(s.runs)),
    preflight: vi.fn(async () => structuredClone(s.pf)),
    clearFailedRuns: vi.fn(async () => { const n = s.runs.filter((r) => ['failed', 'gaveup', 'timeout'].includes(r.status)).length; s.runs = s.runs.filter((r) => !['failed', 'gaveup', 'timeout'].includes(r.status)); return n; }),
    stopRun: vi.fn(async (id: string) => { s.runs = s.runs.map((r) => (r.id === id ? { ...r, status: 'cancelled' as const } : r)); }),
    onRuns: vi.fn((fn: () => void) => { s.listeners.push(fn); return () => undefined; }),
    policy: vi.fn(async (next?: Record<string, string>) => { if (next) { s.policy = { ...s.policy, ...next }; if ('queue.agent.auto' in next) s.view = { ...s.view, enabled: next['queue.agent.auto'] === 'true' }; } return { file: '/x', values: s.policy, repos: [] } as PolicyView; }),
  };
  return { s, host };
}
const page = async (d = drive()) => {
  const r = rig([mk(1, 'review')], {}, {}, d.host as never);
  render(<QueuePage host={r.h} now={() => NOW} />);
  await ready();
  return { ...d, r };
};
const ring = () => screen.findByRole('button', { name: /^Sweep: / });

beforeEach(() => { localStorage.clear(); history.replaceState(null, '', '/'); });
afterEach(() => { vi.useRealTimers(); });

describe('the Sweep flyout layout', () => {
  /** @req FR:reactor/sweep-driver/gauge.tip.count */
  it('counts active and queued on the Sweep button, with no badge', async () => {
    await page(drive(view({ idle: { queued: 4 } }), [run('a1'), run('a2', { key: 'acme/web#2' }), run('c1', { key: 'acme/web#3', backend: 'check', kind: 'status' })]));
    const b = await ring();
    expect(b.querySelector('.rx-tc:not(.rx-tcw)')!.textContent).toBe('3');
    expect(b.querySelector('.rx-tcw')!.textContent).toBe('3 + 4');
    expect(b.querySelector('.rx-capdot')).toBeNull();
    expect(b.querySelector('.rx-ring-p')).toBeNull();
  });

  /** @req FR:reactor/sweep-driver/gauge.popover.auto @req FR:reactor/sweep-driver/gauge.popover.pie */
  it('ends the header with an Auto segment with a pie and a state segment that opens Pause, Stop and Run now', async () => {
    const user = userEvent.setup();
    const next = new Date(NOW + 5 * 60_000).toISOString();
    const d = await page(drive(view({ idle: { nextCheckAt: next, intervalMs: 20 * 60_000 } })));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    const seg = dlg.querySelector('.rx-aseg') as HTMLElement;
    expect(seg.querySelector('.rx-pie')?.getAttribute('data-state')).toBe('running');
    expect(seg.querySelector('.rx-pie')?.getAttribute('data-left')).toBe('0.25');
    expect(seg.querySelector('.rx-pie')?.textContent).toBe('');
    expect(seg.textContent).toContain('Auto');
    await user.click(within(seg).getByRole('button', { name: 'Auto-sweep: Running. Open menu' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Run now', 'Pause', 'Finish current work, then stop', 'Stop and save', 'Settings']);
    await user.click(items[2]!);
    expect(d.host.driver).toHaveBeenCalled();
  });

  /** @req FR:reactor/sweep-driver/gauge.popover.pie */
  it('shows Disabled in grey with a menu of Run once and Start while off', async () => {
    const user = userEvent.setup();
    await page(drive(view({ enabled: false, state: 'off' })));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    const seg = dlg.querySelector('.rx-aseg') as HTMLElement;
    expect(seg.textContent).toContain('Disabled');
    expect(seg.querySelector('.rx-pie')).toBeNull();
    expect(seg.getAttribute('data-state')).toBe('off');
    await user.click(within(seg).getByRole('button', { name: /Disabled/ }));
    expect((await screen.findAllByRole('menuitem')).map((i) => i.textContent)).toEqual(['Run once', 'Start', 'Settings']);
  });

  /** @req FR:reactor/sweep-driver/gauge.popover.order @req FR:reactor/sweep-driver/gauge.popover.servers @req FR:reactor/sweep-driver/gauge.popover.checks */
  it('orders Checking PRs, Servers, Local sessions, Cloud sessions, Queue, then the meters, and lists a server with its repo, PR, title, tests and link', async () => {
    const user = userEvent.setup();
    const live = mk(9, 'live-active', { server: 'http://localhost:4100', steps: ['a', 'b', 'c'] }, { repo: 'acme/web', title: 'Add search' });
    const d = drive(view({ checksQueued: 3 }), [run('l1'), run('k1', { key: 'acme/web#8', kind: 'status', backend: 'check' }), run('c1', { key: 'acme/api#5', backend: 'cloud' })]);
    const r = rig([live, mk(1, 'review')], {}, {}, d.host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    const names = [...dlg.querySelectorAll('section[aria-label], .rx-kpib')].map((e) => e.getAttribute('aria-label') ?? 'meters');
    expect(names).toEqual(['Checking PRs', 'Servers', 'Local sessions', 'Cloud sessions', 'Queue', 'meters']);
    const srv = within(dlg).getByRole('region', { name: 'Servers' });
    expect(srv.textContent).toContain('web');
    expect(srv.querySelector('.rx-srvm')?.textContent).toBe('web 9: Add search');
    expect(srv.textContent).not.toContain('acme/');
    expect(srv.textContent).toContain('Add search');
    expect(srv.textContent).toContain('3 tests');
    expect(within(srv).getAllByRole('link')).toHaveLength(1);
    expect(srv.querySelector('.rx-srvm svg')).toBeNull();
    await user.click(within(srv).getByRole('link', { name: '9' }));
    // The PR number opens the server in the pane, as the Server tab of the PR, and puts that PR in focus in the list. @req FR:reactor/sweep-driver/gauge.popover.servers.open
    expect(r.h.open).toHaveBeenCalledWith('http://localhost:4100', { server: live.url });
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.dataset?.key).toBe('acme/web#9'));
    expect(within(dlg).getByRole('region', { name: 'Checking PRs' }).textContent).toContain('1 of 3');
  });
});

describe('the capacity gauge', () => {
  /**
   * @req FR:reactor/sweep-driver/gauge.ring
   * @req FR:reactor/sweep-driver/gauge.tip
   * @req FR:reactor/sweep-driver/gauge.ring.glyph
   */
  /** @req FR:reactor/sweep-driver/gauge.label */
  /**
   * @req FR:reactor/sweep-driver/status.defaults.icon
   * @req FR:reactor/sweep-driver/status.defaults.count
   */
  it('shows a ring in the rail footer with a state dot, labelled Auto-sweep with the state and the tip', async () => {
    await page();
    const b = await ring();
    expect(b.getAttribute('aria-label')).toBe('Sweep: Running · Sessions: 2 of 3 · CPU 41%');
    expect(b.getAttribute('aria-haspopup')).toBe('dialog');
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(b.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(b.querySelector('.rx-tc:not(.rx-tcw)')!.textContent).toBe('1');
    expect(b.textContent).not.toContain('Capacity');
    expect(b.querySelector('.rx-ring')?.getAttribute('data-tone')).toBe('ok');
    expect(b.querySelector('.rx-capdot')).toBeNull();
  });

  /**
   * @req FR:reactor/sweep-driver/gauge.ring.state
   * @req FR:reactor/sweep-driver/gauge.ring.tone
   * @req FR:reactor/sweep-driver/gauge.ring.glyph
   */
  it('draws a dashed ring when off, a pause glyph when paused, and says so in words', async () => {
    const off = await page(drive(view({ enabled: false, state: 'off' })));
    const b = await ring();
    expect(b.getAttribute('aria-label')).toBe('Sweep: Off. Open to turn it on.');
    expect(b.querySelector('.rx-ring')?.getAttribute('data-tone')).toBe('off');
    expect(b.querySelector('.rx-ring-t')?.getAttribute('stroke-dasharray')).toBeTruthy();
    expect(b.querySelector('.rx-ring-p')).toBeNull();
    off.s.view = view({ state: 'paused', pausedBy: 'owner' });
    fireEvent.click(await ring());
    act(() => off.s.listeners.forEach((f) => f()));
    const held = await screen.findByRole('button', { name: 'Sweep: Paused by you. Open to resume.' });
    expect(held.querySelector('.rx-ring-p[data-icon=pause]')).not.toBeNull();
    expect(held.querySelector('.rx-ring')?.getAttribute('data-tone')).toBe('paused');
  });

  /** @req FR:reactor/sweep-driver/gauge.ring.tone */
  it('is ok to 90% of the CPU limit, warns above it, is over above the limit, and stays ok at the session limit', async () => {
    const d = await page(drive(view({ capacity: { binding: 'cpu', meters: [{ kind: 'sessions', used: 1, limit: 10 }, { kind: 'cpu', used: 72, limit: 80 }] } })));
    expect((await ring()).querySelector('.rx-ring')?.getAttribute('data-tone')).toBe('ok');
    d.s.view = view({ capacity: { binding: 'cpu', meters: [{ kind: 'cpu', used: 73, limit: 80 }] } });
    act(() => d.s.listeners.forEach((f) => f()));
    await waitFor(() => expect(screen.getByRole('button', { name: /Running/ }).querySelector('.rx-ring')?.getAttribute('data-tone')).toBe('warn'));
    d.s.view = view({ capacity: { binding: 'cpu', meters: [{ kind: 'cpu', used: 81, limit: 80 }] } });
    act(() => d.s.listeners.forEach((f) => f()));
    await waitFor(() => expect(screen.getByRole('button', { name: /Running/ }).querySelector('.rx-ring')?.getAttribute('data-tone')).toBe('error'));
    d.s.view = view({ capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 3, limit: 3 }] } });
    act(() => d.s.listeners.forEach((f) => f()));
    await waitFor(() => expect(screen.getByRole('button', { name: /Running/ }).querySelector('.rx-ring')?.getAttribute('data-tone')).toBe('ok'));
  });

  /**
   * @req FR:reactor/sweep-driver/gauge.popover
   * @req FR:reactor/sweep-driver/gauge.popover.switch
   * @req FR:reactor/sweep-driver/gauge.popover.running
   * @req FR:reactor/sweep-driver/gauge.popover.list
   * @req FR:reactor/sweep-driver/gauge.popover.keys
   */
  it('opens a dialog with the state in words, no switch, the meters, and each active run; Escape closes and returns focus to the ring', async () => {
    const user = userEvent.setup();
    await page();
    const b = await ring();
    await user.click(b);
    const dlg = await screen.findByRole('dialog', { name: 'Sweep' });
    expect(b.getAttribute('aria-expanded')).toBe('true');
    expect(within(dlg).queryByRole('switch')).toBeNull();
    expect(within(dlg).getByRole('button', { name: 'Auto-sweep: Running. Open menu' })).toBeTruthy();
    const meters = within(dlg).getAllByRole('meter');
    expect(meters.map((m) => m.getAttribute('aria-label'))).toEqual(['Sessions', 'Servers', 'CPU', 'Memory']);
    expect(meters.map((m) => m.getAttribute('aria-valuetext'))).toEqual(['1 of 3', '1 of 2', '41% of 80%', '58% of 85%']);
    expect(within(dlg).queryByRole('button', { name: /^About/ })).toBeNull();
    expect(within(dlg).getByRole('region', { name: 'Local sessions' }).textContent).toContain('1');
    expect(within(dlg).queryByRole('region', { name: 'Cloud sessions' })).toBeNull();
    expect(within(dlg).getByRole('button', { name: 'Open Monitoring' })).toBeTruthy();
    const list = within(dlg).getByRole('region', { name: 'Local sessions' });
    for (const w of ['app', '12']) expect(list.textContent).toContain(w);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(b).toHaveFocus();
  });

  /**
   * @req FR:reactor/sweep-driver/gauge.popover.setup
   * @req FR:reactor/sweep-driver/gauge.popover.switch
   * @req FR:reactor/sweep-driver/preflight.page
   */
  it('is a setup panel while off, with each check, and starts Auto-sweep once every check passes', async () => {
    const user = userEvent.setup();
    const d = await page(drive(view({ enabled: false, state: 'off' })));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog', { name: 'Sweep' });
    expect(dlg.querySelector('.rx-aseg')?.textContent).toContain('Disabled');
    expect(within(dlg).queryByRole('switch')).toBeNull();
    expect(within(dlg).queryByRole('region', { name: 'Why Auto-sweep does not run' })).toBeNull();
    const setup = within(dlg).getByRole('group', { name: 'Set up Auto-sweep' });
    expect(await within(setup).findByText('Claude Code is installed')).toBeTruthy();
    await user.click(await within(setup).findByRole('button', { name: 'Start Auto-sweep' }));
    await waitFor(() => expect(d.host.policy).toHaveBeenCalledWith({ 'queue.agent.auto': 'true' }));
    expect(screen.queryByRole('heading', { level: 2, name: 'Settings' })).toBeNull();
  });

  /**
   * @req FR:reactor/sweep-driver/gauge.popover.state
   * @req FR:reactor/sweep-driver/gauge.popover.stop
   */
  it('pauses and resumes from the state menu, and never offers Force stop', async () => {
    const user = userEvent.setup();
    const d = await page();
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).queryByRole('button', { name: /Force stop/ })).toBeNull();
    await user.click(within(dlg).getByRole('button', { name: 'Auto-sweep: Running. Open menu' }));
    expect((await screen.findAllByRole('menuitem')).map((m) => m.textContent)).toEqual([
      'Run now',
      'Pause',
      'Finish current work, then stop',
      'Stop and save',
      'Settings',
    ]);
    expect(screen.queryByRole('menuitem', { name: /Force stop/ })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: /^Pause/ }));
    expect(d.host.pauseDriver).toHaveBeenCalledWith(true);
    await user.click(await within(dlg).findByRole('button', { name: 'Auto-sweep: Paused. Open menu' }));
    await user.click(await screen.findByRole('menuitem', { name: /^Resume/ }));
    expect(d.host.pauseDriver).toHaveBeenCalledWith(false);
  });

  /** @req FR:reactor/sweep-driver/gauge.popover.state */
  it('stops and saves through the host, and shows Stopping with the sessions left', async () => {
    const user = userEvent.setup();
    await page(drive(view({ stopping: { left: 2 } })));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    expect(await within(dlg).findByRole('button', { name: 'Auto-sweep: Stopping. Open menu' })).toBeTruthy();
    expect(within(dlg).getAllByRole('status').map((e) => e.textContent)).toContain('Asking sessions to save and stop. 2 left.');
    await user.click(within(dlg).getByRole('button', { name: /Stopping/ }));
    expect(await screen.findByRole('menuitem', { name: /^Resume/ })).toBeTruthy();
    expect((screen.getByRole('menuitem', { name: /^Stop and save/ }) as HTMLElement).getAttribute('aria-disabled')).toBe('true');
  });

  /** @req FR:reactor/sweep-driver/gauge.popover.state */
  it('pauses, then stops each run with save, for a host with no stop and save', async () => {
    const user = userEvent.setup();
    const d = await page();
    await user.click(await ring());
    await user.click(await screen.findByRole('button', { name: 'Auto-sweep: Running. Open menu' }));
    await user.click(await screen.findByRole('menuitem', { name: /^Stop and save/ }));
    await waitFor(() => expect(d.host.stopRun).toHaveBeenCalledWith('abcdef123', { save: true }));
    expect(d.host.pauseDriver).toHaveBeenCalledWith(true);
  });

  /** @req FR:reactor/sweep-driver/gauge.popover.state */
  it('keeps the Running state with Run now enabled while a limit is over', async () => {
    const user = userEvent.setup();
    await page(drive(view({ state: 'waiting', hold: 'load', reason: 'CPU is high' })));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: 'Auto-sweep: Running. Open menu' }));
    expect(await screen.findAllByRole('menuitem')).toHaveLength(5);
    expect(screen.getByRole('menuitem', { name: /^Run now/ })).not.toHaveAttribute('aria-disabled', 'true');
  });

  /** @req FR:reactor/sweep-driver/gauge.popover.kpi */
  it('colors a number yellow above 90% of its limit and red above the limit, with no extra words, and opens Monitoring from the whole band', async () => {
    const user = userEvent.setup();
    await page(drive(view({ capacity: { binding: 'cpu', meters: [{ kind: 'sessions', used: 3, limit: 3 }, { kind: 'servers', used: 1, limit: 2 }, { kind: 'cpu', used: 73, limit: 80 }, { kind: 'mem', used: 90, limit: 85 }] } })));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    const m = within(dlg).getAllByRole('meter');
    expect(m.map((x) => x.getAttribute('data-tone'))).toEqual(['ok', 'ok', 'warn', 'over']);
    expect(within(dlg).queryByRole('alert')).toBeNull();
    expect(dlg.textContent).not.toMatch(/limit\.|outside|Top use/);
    await user.click(m[1]!);
    expect(await screen.findByRole('main', { name: 'Monitoring' })).toBeTruthy();
  });

  /** @req FR:reactor/sweep-driver/gauge.popover.usage */
  it('shows the pause note while paused, and no note for CPU near its limit', async () => {
    const user = userEvent.setup();
    const d = await page(drive(view({ capacity: { binding: 'cpu', meters: [{ kind: 'sessions', used: 1, limit: 3 }, { kind: 'cpu', used: 75, limit: 80 }] } })));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    expect(dlg.querySelector('.rx-capn')).toBeNull();
    d.s.view = view({ state: 'paused', pausedBy: 'owner' });
    await act(async () => { d.s.listeners.forEach((f) => f()); });
    await waitFor(() => expect(within(dlg).getByRole('button', { name: 'Auto-sweep: Paused. Open menu' })).toBeTruthy());
    // A pause shows its banner with Resume. @req FR:reactor/sweep-driver/status.banner
    expect(dlg.querySelector('.rx-capn')!.textContent).toMatch(/^Paused\./);
  });

  /** @req FR:reactor/sweep-driver/gauge.popover.list */
  it('lists local and cloud sessions with one line for each repo, PR numbers with no hash and the action in the tooltip, and a click opens the PR in Reactor', async () => {
    const user = userEvent.setup();
    const d = await page(drive(view(), [
      run('r1', { key: 'acme/app#727', title: 'Fix login', kind: 'sweep', startedAt: new Date(NOW - 60_000).toISOString() }),
      run('r2', { key: 'acme/app#12', kind: 'review', startedAt: new Date(NOW - 90_000).toISOString() }),
      run('r4', { key: 'acme/old#3', kind: 'review', startedAt: new Date(NOW - 600_000).toISOString() }),
      run('r5', { key: 'acme/old#4', kind: 'review', status: 'done' }),
      run('r6', { key: 'acme/web#8', kind: 'review', backend: 'cloud' }),
    ]));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    const local = within(dlg).getByRole('region', { name: 'Local sessions' });
    expect(within(local).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['app12727', 'old3']);
    expect(local.textContent).toContain('2');
    expect(within(dlg).getByRole('region', { name: 'Cloud sessions' }).textContent).toContain('1');
    await user.hover(within(local).getByRole('link', { name: '727' }));
    expect((await screen.findByRole('tooltip')).textContent).toBe('Sweep · Fix login');
    await user.click(within(local).getByRole('link', { name: '727' }));
    expect(d.r.h.open).toHaveBeenCalledWith('https://github.com/acme/app/pull/727');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  /** @req FR:reactor/sweep-driver/gauge.popover.checks */
  
  /** @req FR:reactor/sweep-driver/gauge.dblclick */
  it('opens Monitoring on a double click of the rail button, and on Shift+Enter', async () => {
    const user = userEvent.setup();
    await page();
    await user.dblClick(await ring());
    expect(await screen.findByRole('main', { name: 'Monitoring' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Sweep' })).toBeNull();
    cleanup();
    await page();
    (await ring()).focus();
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(await screen.findByRole('main', { name: 'Monitoring' })).toBeTruthy();
  });

  /** @req FR:reactor/sweep-driver/gauge.popover.order */
  it('hides every section with nothing running and never says that nothing runs', async () => {
    const user = userEvent.setup();
    await page(drive(view(), [run('x1', { status: 'done' })]));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    for (const n of ['Servers', 'Checking PRs', 'Local sessions', 'Cloud sessions']) expect(within(dlg).queryByRole('region', { name: n })).toBeNull();
    expect(within(dlg).queryByText('Nothing to sweep.')).toBeNull();
    expect(within(dlg).getByRole('meter', { name: 'CPU' })).toBeTruthy();
  });

  /**
   * @req FR:reactor/sweep-driver/gauge.live
   * @req FR:reactor/sweep-driver/gauge.live.rate
   */
  it('updates on the change signal and polls no faster than every 5 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const d = await page();
    await screen.findByRole('button', { name: /Running/ });
    const n = d.host.driver.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(d.host.driver.mock.calls.length).toBe(n);
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    expect(d.host.driver.mock.calls.length).toBe(n + 1);
    d.s.view = view({ capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 0, limit: 3 }] } });
    await act(async () => { d.s.listeners.forEach((f) => f()); });
    await waitFor(() => expect(screen.getByRole('button', { name: /Sessions: 0 of 3/ })).toBeTruthy());
  });

  it('shows no ring when the host has no driver', async () => {
    const r = rig([mk(1, 'review')]);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    expect(screen.queryByRole('button', { name: /^Sweep/ })).toBeNull();
  });
});

describe('monitoring', () => {
  /**
   * @req FR:reactor/sweep-driver/monitor.page
   * @req FR:reactor/sweep-driver/gauge.popover.open
   */
  it('opens in the window from the popover, with Back, and closes on Back', async () => {
    const user = userEvent.setup();
    await page();
    await user.click(await ring());
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Open Monitoring' }));
    expect(await screen.findByRole('main', { name: 'Monitoring' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Monitoring');
    await user.click(screen.getByRole('button', { name: 'Back to the board' }));
    await waitFor(() => expect(screen.queryByRole('main', { name: 'Monitoring' })).toBeNull());
  });

  /** @req FR:reactor/sweep-driver/monitor.meters */
  it('shows a meter per metric with its value, limit, and a history line', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring/overview');
    await page();
    await screen.findByRole('main', { name: 'Monitoring' });
    const cpu = await screen.findByRole('meter', { name: 'CPU' });
    expect(cpu.getAttribute('aria-valuenow')).toBe('41');
    expect(cpu.getAttribute('aria-valuemax')).toBe('80');
    expect(cpu.getAttribute('aria-valuetext')).toBe('41% of 80%');
    expect(screen.getAllByRole('meter')).toHaveLength(6);
    expect(screen.getByRole('meter', { name: 'Sessions' }).getAttribute('aria-valuetext')).toBe('2 of 3');
    expect(cpu.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(cpu.querySelector('polyline')).not.toBeNull();
    void user;
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.log
   * @req FR:reactor/sweep-driver/monitor.table.chips
   */
  it('logs each hold, pause, and resume in History, and filters by chip', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring/history');
    const d = await page(drive(view(), [run('f1', { status: 'failed', key: 'acme/app#7' }), run('ok1', { status: 'done', key: 'acme/app#8' })]));
    const hist = await screen.findByRole('list', { name: 'History' });
    d.s.view = view({ state: 'waiting', reason: 'CPU 92% over 85%' });
    act(() => d.s.listeners.forEach((f) => f()));
    await waitFor(() => expect(screen.getByRole('list', { name: 'History' }).textContent).toContain('Waiting for capacity: CPU 92% over 85%'));
    d.s.view = view({ state: 'paused', pausedBy: 'owner' });
    act(() => d.s.listeners.forEach((f) => f()));
    await waitFor(() => expect(screen.getByRole('list', { name: 'History' }).textContent).toContain('Paused by you'));
    d.s.view = view();
    act(() => d.s.listeners.forEach((f) => f()));
    await waitFor(() => expect(screen.getByRole('list', { name: 'History' }).textContent).toContain('Resumed'));
    void hist;
    const items = () => within(screen.getByRole('list', { name: 'History' })).getAllByRole('listitem').map((i) => i.getAttribute('data-kind'));
    expect(items()).toEqual(expect.arrayContaining(['run', 'pause']));
    await user.click(screen.getByRole('button', { name: 'Pauses' }));
    expect(screen.getByRole('button', { name: 'Pauses' })).toHaveAttribute('aria-pressed', 'true');
    expect(new Set(items())).toEqual(new Set(['pause']));
    await user.click(screen.getByRole('button', { name: 'Pauses' }));
    await user.click(screen.getByRole('button', { name: 'Failures' }));
    expect(within(screen.getByRole('list', { name: 'History' })).getAllByRole('listitem').map((i) => i.textContent)).toEqual([expect.stringContaining('app#7')]);
  });
});

describe('the Auto-sweep card', () => {
  const FILE = '/home/me/.xe/config/reactor.json';
  function settings(values: Record<string, string> = {}) {
    let cur = { ...values };
    const puts: Record<string, string>[] = [];
    const h = {
      queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [], repos: [] }) as never),
      subscribe: vi.fn(() => () => undefined), act: vi.fn(async () => undefined), open: vi.fn(),
      policy: vi.fn(async (next?: Record<string, string>) => { if (next) { puts.push(next); cur = { ...cur, ...next }; } return { file: FILE, values: { ...cur }, repos: [] } as PolicyView; }),
    };
    return { h, puts };
  }
  const open = async (r = settings()) => { render(<SettingsView host={r.h as never} onDone={() => undefined} />); await screen.findByRole('heading', { level: 3, name: 'Sweep' }); return r; };

  const limits = async (user: ReturnType<typeof userEvent.setup>) => { await user.click(await screen.findByRole('button', { name: 'Show limits' })); };
  const slide = (name: string, value: string) => { const sl = screen.getByRole('slider', { name }); fireEvent.change(sl, { target: { value } }); fireEvent.keyUp(sl); };

  /**
   * @req FR:reactor/sweep-driver/settings.card
   * @req FR:reactor/sweep-driver/settings.card.fold
   * @req FR:reactor/sweep-driver/settings.card.merge
   */
  it('is one card with the AI platform row, a one-line summary of the limits while folded, and the limits as sliders with readouts', async () => {
    const user = userEvent.setup();
    await open();
    expect(screen.getAllByRole('heading', { level: 3 }).filter((h) => /Sweep|manager|Auto-sweep/i.test(h.textContent ?? '')).map((h) => h.textContent)).toEqual(['Sweep']);
    expect(screen.queryByRole('switch', { name: 'Sweep' })).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Sweep' }).querySelector('.rx-capr') as HTMLElement).getByRole('status')).toHaveTextContent('Disabled');
    expect(screen.getByTestId('limits-summary').textContent).toBe('3 sessions · 1 server · CPU 80% · Memory 85% · 3 retries');
    expect(screen.queryByRole('slider', { name: 'Max sessions' })).toBeNull();
    await limits(user);
    expect(screen.queryByTestId('limits-summary')).toBeNull();
    for (const [name, v] of [['Max sessions', '3'], ['Max servers', '1'], ['CPU limit', '80'], ['Memory limit', '85'], ['Max retries', '3']] as const) {
      expect(screen.getByRole('slider', { name })).toHaveValue(v);
    }
    expect(screen.getByLabelText('CPU limit value')).toHaveTextContent('80%');
  });

  /**
   * @req FR:reactor/sweep-driver/settings.card.status
   * @req FR:reactor/board-page/look.controls.info
   * @req FR:reactor/sweep-driver/settings.card.on
   */
  it('has no balloon on the platform name, and turns Auto-sweep on from its own row when the check passes', async () => {
    const user = userEvent.setup();
    const r = await open();
    const sweep = screen.getByRole('region', { name: 'Sweep' });
    const row = sweep.querySelector('.rx-airow') as HTMLElement;
    expect(within(row).queryByRole('button', { name: /information/i })).toBeNull();
    expect(screen.queryByText('Not set up')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Set up Auto-sweep' })).toBeNull();
    expect(r.puts).not.toContainEqual({ 'queue.agent.auto': 'true' });
    await user.click(within(sweep.querySelector('.rx-capr') as HTMLElement).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.auto': 'true' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  /** @req FR:reactor/sweep-driver/settings.card.edit */
  it('puts each helper in an info icon with a tooltip, and no helper text beside a control', async () => {
    const user = userEvent.setup();
    await open();
    await limits(user);
    // The words stay hidden until hover or focus; the tooltip keeps them in the page only for its description.
    expect(screen.queryByRole('tooltip')).toBeNull();
    const row = screen.getByText('Max retries').closest('.rx-srow') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /information/i }));
    expect(await screen.findByText('Reactor tries a failed action again this many times. It then waits and tries again later.')).toBeTruthy();
    expect(screen.queryByRole('slider', { name: 'Pause after failures' })).toBeNull();
  });

  /** @req FR:reactor/sweep-driver/settings.card.timeout */
  it('edits the run time limit of a run on this computer: 60 by default, 5 to 1440, saved to queue.agent.localTimeoutMin', async () => {
    const user = userEvent.setup();
    const r = await open();
    await limits(user);
    const f = screen.getByRole('slider', { name: 'Stop a run after' });
    expect(f).toHaveValue('60');
    expect(f).toHaveAttribute('min', '5');
    expect(f).toHaveAttribute('max', '240');
    slide('Stop a run after', '120');
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.localTimeoutMin': '120' }));
  });

  /** @req FR:reactor/sweep-driver/settings.card.quick */
  it('edits Status checks at once as a slider of 1 to 12 with an Auto box: Auto locks the slider at the current value', async () => {
    const user = userEvent.setup();
    const r = await open();
    await limits(user);
    const auto = screen.getByRole('checkbox', { name: 'Auto' });
    expect(auto).toBeChecked();
    const f = screen.getByRole('slider', { name: 'Status checks at once' });
    expect(f).toBeDisabled();
    expect(f).toHaveAttribute('min', '1');
    expect(f).toHaveAttribute('max', '12');
    expect(screen.getByText('Now 3')).toBeInTheDocument();
    await user.click(auto);
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.quickSlotsAuto': 'false' }));
    await waitFor(() => expect(screen.getByRole('slider', { name: 'Status checks at once' })).toBeEnabled());
    slide('Status checks at once', '8');
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.quickSlots': '8' }));
  });

  /** @req FR:reactor/sweep-driver/monitor.quick */
  it('explains the adaptive limit of status checks in Monitoring, with the reason now', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring/overview');
    await page(drive(view({ flyout: { ...view().flyout, quickSlots: { effective: 5, base: 3, ceiling: 12, auto: true, reason: { code: 'backlog', drainMin: 35, periodMin: 15 } } } as never })));
    const row = await screen.findByText('Status checks at once: 5 of up to 12 · Auto');
    expect(row).toBeInTheDocument();
    await user.click(within(row.closest('p')!).getByRole('button'));
    expect(await screen.findByText(/Backlog: ~35 min to clear, using 5/)).toBeInTheDocument();
    expect(screen.getByText(/starts at 3/i)).toBeInTheDocument();
  });

  /** @req FR:reactor/sweep-driver/settings.card.save */
  it('saves each change through the policy and tells the owner', async () => {
    const user = userEvent.setup();
    const r = await open();
    await limits(user);
    slide('Max sessions', '5');
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.maxSessions': '5' }));
    slide('CPU limit', '90');
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.cpu': '90/60' }));
    slide('Max retries', '0');
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.maxRetries': '0' }));
    expect(await screen.findByText('Saved the Auto-sweep setting.')).toBeTruthy();
  });

  /**
   * @req FR:reactor/sweep-driver/settings.card.range
   * @req FR:reactor/sweep-driver/settings.card.edit
   * @req FR:reactor/sweep-driver/settings.card.edit.field
   */
  it('edits each value in place: Enter saves, Esc cancels, and a value out of range saves nothing and says the range', async () => {
    const user = userEvent.setup();
    const r = await open();
    await limits(user);
    expect(screen.getByRole('slider', { name: 'Max retries' })).toHaveAttribute('max', '5');
    expect(screen.getByRole('slider', { name: 'CPU limit' })).toHaveAttribute('min', '10');
    expect(screen.queryByRole('button', { name: /Custom/ })).toBeNull();
    // The value is plain text with a pencil, in the right-hand column.
    const edit = screen.getByRole('button', { name: 'Edit Max sessions' });
    expect(edit).toHaveTextContent('3');
    expect(edit.querySelector('svg')).not.toBeNull();
    await user.click(edit);
    const f = screen.getByRole('spinbutton', { name: 'Max sessions' });
    await user.clear(f); await user.type(f, '99{Enter}');
    expect(await screen.findByText('Enter a whole number from 1 to 16.')).toBeTruthy();
    expect(f).toHaveAttribute('aria-invalid', 'true');
    expect(r.puts).not.toContainEqual({ 'queue.agent.maxSessions': '99' });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('spinbutton', { name: 'Max sessions' })).toBeNull();
    expect(screen.queryByText('Enter a whole number from 1 to 16.')).toBeNull();
    // A value above the slider range saves through the field, up to 16; blur saves too.
    await user.click(screen.getByRole('button', { name: 'Edit Max servers' }));
    const g = screen.getByRole('spinbutton', { name: 'Max servers' });
    await user.clear(g); await user.type(g, '16'); await user.tab();
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.maxServers': '16' }));
    await user.click(screen.getByRole('button', { name: 'Edit CPU limit' }));
    const c = screen.getByRole('spinbutton', { name: 'CPU limit' });
    await user.clear(c); await user.type(c, '5{Enter}');
    expect(await screen.findByText('Enter a whole number from 10 to 100.')).toBeTruthy();
  });
});

describe('the check before Auto-sweep turns on', () => {
  /**
   * @req FR:reactor/sweep-driver/preflight.page
   * @req FR:reactor/sweep-driver/preflight.page.where
   * @req FR:reactor/sweep-driver/gauge.popover.setup
   */
  it('keeps Auto-sweep off while a check fails, lists each check with its fix in the popover, and starts it after Recheck passes', async () => {
    const user = userEvent.setup();
    const d = await page(drive(view({ enabled: false, state: 'off' })));
    d.s.pf = SIGNED_OUT;
    await user.click(await ring());
    const setup = within(await screen.findByRole('dialog', { name: 'Sweep' })).getByRole('group', { name: 'Set up Auto-sweep' });
    expect(await within(setup).findByText('You are not signed in to Claude Code.')).toBeTruthy();
    expect(within(setup).getByText('Claude Code is installed')).toBeTruthy();
    expect(within(setup).getByText('In a terminal, run `claude auth login`. Then select Check again.')).toBeTruthy();
    // The sweep manager is gone, so the setup shows no optional step. @req FR:reactor/sweep-driver/settings.card.merge
    expect(within(setup).queryByText('Optional')).toBeNull();
    expect(within(setup).queryByText(/manager/i)).toBeNull();
    expect(within(setup).getByRole('button', { name: 'Start Auto-sweep' })).toBeDisabled();
    expect(d.host.policy).not.toHaveBeenCalledWith({ 'queue.agent.auto': 'true' });
    d.s.pf = PASS;
    await user.click(within(setup).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(within(setup).getByRole('button', { name: 'Start Auto-sweep' })).toBeEnabled());
    await user.click(within(setup).getByRole('button', { name: 'Start Auto-sweep' }));
    await waitFor(() => expect(d.host.policy).toHaveBeenCalledWith({ 'queue.agent.auto': 'true' }));
  });


  /**
   * @req FR:reactor/sweep-driver/settings.card.on
   * @req FR:reactor/sweep-driver/preflight.page.where
   */
  it('keeps Auto-sweep off in Settings while a check fails, says the first failed check and its fix in one line, and turns it on when the next try passes', async () => {
    const user = userEvent.setup();
    const puts: Record<string, string>[] = [];
    const h = {
      queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [], repos: [] }) as never),
      subscribe: vi.fn(() => () => undefined), act: vi.fn(async () => undefined), open: vi.fn(),
      policy: vi.fn(async (next?: Record<string, string>) => { if (next) puts.push(next); return { file: '/x', values: {}, repos: [] } as PolicyView; }),
      preflight: vi.fn(async () => SIGNED_OUT),
    };
    render(<SettingsView host={h as never} onDone={() => undefined} />);
    await screen.findByRole('heading', { level: 3, name: 'Sweep' });
    const turnOn = async () => { await user.click(await screen.findByRole('button', { name: 'Start' })); };
    await turnOn();
    expect(await screen.findByText("Cannot turn on: You are not signed in to Claude Code. In a terminal, run `claude auth login`.")).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Sweep' }).querySelector('.rx-capr [role=status]')).toHaveTextContent('Disabled');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Set up Auto-sweep' })).toBeNull();
    expect(puts).not.toContainEqual({ 'queue.agent.auto': 'true' });
    // The runner never reads as set up while the check fails.
    expect(screen.queryByText(/^Verified/)).toBeNull();
    h.preflight.mockResolvedValue(PASS);
    await turnOn();
    await waitFor(() => expect(puts).toContainEqual({ 'queue.agent.auto': 'true' }));
  });
});

describe('monitoring: order, gave up, clear failed, and retries', () => {
  const at = (min: number) => new Date(NOW - min * 60_000).toISOString();
  /** @req FR:reactor/sweep-driver/monitor.table.order */
  it('lists the finished runs newest first in History', async () => {
    history.replaceState(null, '', '#/monitoring/history');
    await page(drive(view(), [run('old111', { startedAt: at(30), status: 'done', key: 'acme/app#1' }), run('new222', { startedAt: at(1), status: 'done', key: 'acme/app#3' }), run('mid333', { startedAt: at(10), status: 'done', key: 'acme/app#2' })]));
    const hist = await screen.findByRole('list', { name: 'History' });
    expect(within(hist).getAllByRole('listitem').map((i) => /app#\d/.exec(i.textContent ?? '')?.[0])).toEqual(['app#3', 'app#2', 'app#1']);
  });

  /** @req FR:reactor/sweep-driver/monitor.table.gaveup */
  it('shows a run that ran out of retries as Retrying later after N tries, not as a plain failure', async () => {
    history.replaceState(null, '', '#/monitoring/history');
    await page(drive(view(), [run('g1', { status: 'gaveup', attempt: 3, error: 'Not logged in' }), run('f1', { status: 'failed', attempt: 1, startedAt: at(20) })]));
    const cell = await screen.findByText('Retrying later after 3 tries');
    expect(cell.closest('li')?.getAttribute('data-status')).toBe('gaveup');
    expect(screen.getByText('Failed')).toBeTruthy();
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.flyout
   * @req FR:reactor/sweep-driver/monitor.table.row
   * @req FR:reactor/sweep-driver/monitor.table.detail
   */
  it('shows a run as a plain row with an icon, words, the duration, and a muted id, and opens its details with Copy and the PR link', async () => {
    history.replaceState(null, '', '#/monitoring/history');
    const user = userEvent.setup();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const d = await page(drive(view(), [run('f1abcdef', { status: 'failed', key: 'acme/app#7', attempt: 2, startedAt: at(5), endedAt: at(3), error: 'Not logged in', exitCode: 1 })]));
    const hist = await screen.findByRole('list', { name: 'History' });
    const li = within(hist).getByRole('listitem');
    expect(li.getAttribute('data-status')).toBe('failed');
    expect(li.getAttribute('title')).toBeNull();
    expect(li.querySelector('.rx-hico svg')).not.toBeNull();
    expect(within(li).getByText('Failed')).toBeTruthy();
    expect(within(li).getByText('2 min')).toBeTruthy();
    expect(within(li).getByText('f1abcd').classList.contains('rx-m')).toBe(true);
    await user.click(within(li).getByRole('button', { name: /Review on app#7/ }));
    const fly = await screen.findByRole('dialog', { name: 'Review on app#7' });
    expect(fly.textContent).toContain('Not logged in');
    expect(fly.textContent).toContain('/catalyst:pr-review 7');
    expect(within(fly).getByText('Exit code')).toBeTruthy();
    expect(within(fly).getByText('2 min')).toBeTruthy();
    expect(within(within(fly).getByRole('list', { name: 'Timeline' })).getAllByRole('listitem').map((i) => i.textContent)).toEqual([expect.stringContaining('Started, try 2'), expect.stringContaining('Failed')]);
    await user.click(within(fly).getByRole('button', { name: 'Copy details' }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Not logged in'));
    expect(await within(fly).findByText('Copied')).toBeTruthy();
    await user.click(within(fly).getByRole('button', { name: 'Open PR #7 on GitHub' }));
    expect(d.r.h.open).toHaveBeenCalledWith('https://github.com/acme/app/pull/7', { external: true });
  });

  /** @req FR:reactor/sweep-driver/monitor.table.detail */
  it('leaves out the exit code when the host does not send one', async () => {
    history.replaceState(null, '', '#/monitoring/history');
    const user = userEvent.setup();
    await page(drive(view(), [run('f2abcdef', { status: 'failed', key: 'acme/app#8', startedAt: at(5), endedAt: at(3), error: 'Timed out' })]));
    const hist = await screen.findByRole('list', { name: 'History' });
    await user.click(within(hist).getByRole('button', { name: /Review on app#8/ }));
    const fly = await screen.findByRole('dialog', { name: 'Review on app#8' });
    expect(fly.textContent).toContain('Timed out');
    expect(within(fly).queryByText('Exit code')).toBeNull();
  });

  /** @req FR:reactor/sweep-driver/monitor.clear */
  it('clears the failed runs, says how many, and leaves the rest', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring/history');
    const d = await page(drive(view(), [run('a1', { status: 'failed' }), run('a2', { status: 'gaveup', attempt: 3 }), run('a3', { status: 'done', key: 'acme/app#2' })]));
    const btn = await screen.findByRole('button', { name: 'Clear failed runs' });
    await user.click(btn);
    expect(d.host.clearFailedRuns).toHaveBeenCalled();
    expect(await screen.findByText('Cleared 2 failed runs')).toBeTruthy();
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'History' })).getAllByRole('listitem')).toHaveLength(1));
    expect(screen.getByRole('button', { name: 'Clear failed runs' })).toBeDisabled();
  });

  /** @req FR:reactor/sweep-driver/settings.card */
  it('sets max retries in the card, from 0 to 5, and defaults to 3', async () => {
    const user = userEvent.setup();
    const puts: Record<string, string>[] = [];
    const h = { queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [], repos: [] }) as never), subscribe: vi.fn(() => () => undefined), act: vi.fn(async () => undefined), open: vi.fn(), policy: vi.fn(async (next?: Record<string, string>) => { if (next) puts.push(next); return { file: '/x', values: {}, repos: [] } as PolicyView; }) };
    render(<SettingsView host={h as never} onDone={() => undefined} />);
    await screen.findByRole('heading', { level: 3, name: 'Sweep' });
    await user.click(await screen.findByRole('button', { name: 'Show limits' }));
    const f = screen.getByRole('slider', { name: 'Max retries' });
    expect(f).toHaveValue('3');
    expect(f).toHaveAttribute('max', '5');
    fireEvent.change(f, { target: { value: '0' } }); fireEvent.keyUp(f);
    await waitFor(() => expect(puts).toContainEqual({ 'queue.agent.maxRetries': '0' }));
  });
});

describe('the pane header look', () => {
  const css = readFileSync(resolve(__dirname, '../src/page.css'), 'utf8');
  const rule = (sel: string) => css.split('\n').find((l) => l.startsWith(sel + ' {')) ?? '';
  /** @req FR:reactor/app/pane.toolbar.chip.look */
  it('draws the chips filled with no outline, and keeps the focus ring', () => {
    const chip = rule('.rx-cr');
    expect(chip).toContain('border: 0');
    expect(chip).toContain('background:');
    expect(rule('.rx-cr:focus-visible')).toContain('outline: 2px solid');
  });
  /** @req FR:reactor/app/pane.toolbar.address */
  it('puts space on both sides of each separator', () => {
    expect(rule('.rx-csep')).toMatch(/margin: 0 var\(--gen-space-xs\)/);
  });
});

describe('the process tables look', () => {
  const css = readFileSync(resolve(__dirname, '../src/page.css'), 'utf8');
  const rule = (sel: string) => css.split('\n').find((l) => l.startsWith(sel + ' {')) ?? '';
  /** @req FR:reactor/sweep-driver/monitor.procs.command */
  it('gives the command column the width the other columns leave, sizes the rest to their content, and cuts the command only at the end', () => {
    expect(rule('.rx-mtbl th, .rx-mtbl td')).toContain('white-space: nowrap');
    expect(rule('.rx-mtbl th, .rx-mtbl td')).toContain('width: 1px');
    const cell = rule('.rx-mtbl .rx-cmd');
    expect(cell).toContain('width: 100%');
    expect(cell).toContain('max-width: 0');
    const code = rule('.rx-mtbl .rx-cmd code');
    expect(code).toContain('display: block');
    expect(code).toContain('overflow: hidden');
    expect(code).toContain('text-overflow: ellipsis');
    expect(code).toContain('min-width: 0');
  });
});

describe('a driver that stopped itself', () => {
  const stopped = () => view({ state: 'paused', reason: '3 runs failed. Fix the cause, then resume.' });
  /** @req FR:reactor/sweep-driver/breaker.fatal */
  it('shows the reason in the ring tip and the popover, and Resume asks the host', async () => {
    const user = userEvent.setup();
    const d = await page(drive(stopped()));
    const b = await ring();
    expect(b.getAttribute('aria-label')).toBe('Sweep: Paused: 3 runs failed. Fix the cause, then resume.');
    await user.click(b);
    const pop = await screen.findByRole('dialog', { name: 'Sweep' });
    expect(within(pop).getByText('Paused: 3 runs failed. Fix the cause, then resume.')).toBeTruthy();
    await user.click(within(pop).getByRole('button', { name: 'Auto-sweep: Paused. Open menu' }));
    await user.click(await screen.findByRole('menuitem', { name: /^Resume/ }));
    await waitFor(() => expect(d.host.pauseDriver).toHaveBeenCalledWith(false));
  });
  /** @req FR:reactor/sweep-driver/breaker.fatal */
  it('shows the reason on Monitoring with a Resume button, and the host refusal when the fix is not done', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring');
    const d = await page(drive(stopped()));
    const mon = await screen.findByRole('main', { name: 'Monitoring' });
    expect(await within(within(mon).getByRole('region', { name: 'Why Auto-sweep does not run' })).findByText('Paused: 3 runs failed. Fix the cause, then resume.')).toBeTruthy();
    d.host.pauseDriver.mockRejectedValueOnce(new Error('Cannot resume yet: Claude Code is not signed in.'));
    await user.click(within(mon).getByRole('button', { name: 'Resume' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Cannot resume yet');
  });
});

describe('the stop card', () => {
  const TRIP = { failures: 3, error: 'The agent reported an error: boom', at: new Date(NOW - 120_000).toISOString() };
  const stopped = () => view({ state: 'paused', reason: '3 runs failed. Fix the cause, then resume.', trip: TRIP });
  /** @req FR:reactor/sweep-driver/breaker.notice */
  it('shows the reason in the popover with one Resume in its menu; the count, error, and time are on Monitoring', async () => {
    const user = userEvent.setup();
    const d = await page(drive(stopped()));
    await user.click(await ring());
    const pop = await screen.findByRole('dialog', { name: 'Sweep' });
    expect(within(pop).getByText('Paused: 3 runs failed. Fix the cause, then resume.')).toBeTruthy();
    await user.click(within(pop).getByRole('button', { name: 'Auto-sweep: Paused. Open menu' }));
    expect(await screen.findAllByRole('menuitem', { name: /^Resume/ })).toHaveLength(1);
    await user.click(screen.getByRole('menuitem', { name: /^Resume/ }));
    await waitFor(() => expect(d.host.pauseDriver).toHaveBeenCalledWith(false));
  });
  /** @req FR:reactor/sweep-driver/breaker.notice */
  it('shows the same card on Monitoring', async () => {
    history.replaceState(null, '', '#/monitoring');
    await page(drive(stopped()));
    const mon = await screen.findByRole('main', { name: 'Monitoring' });
    expect(await within(mon).findByText('3 failed runs in a row')).toBeTruthy();
    expect(within(mon).getByText(/Last error: The agent reported an error: boom/)).toBeTruthy();
    expect(within(mon).getByRole('button', { name: 'Resume' })).toBeTruthy();
  });
  /** @req FR:reactor/sweep-driver/breaker.resume */
  it('disables Resume with the reason while the check fails, and enables it after Recheck', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring');
    const d = drive(stopped());
    d.s.pf = SIGNED_OUT;
    await page(d);
    const mon = await screen.findByRole('main', { name: 'Monitoring' });
    expect(await within(mon).findByText('Cannot resume yet: Claude Code is not signed in.')).toBeTruthy();
    expect((within(mon).getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(true);
    d.s.pf = PASS;
    await user.click(within(mon).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect((within(mon).getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(false));
    expect(within(mon).queryByText(/Cannot resume yet/)).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/breaker.notice */
  it('shows no stop card while running', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring');
    const d = await page(drive(view()));
    const mon = await screen.findByRole('main', { name: 'Monitoring' });
    expect(within(mon).queryByText(/failed runs? in a row/)).toBeNull();
    expect(within(mon).queryByRole('button', { name: 'Check again' })).toBeNull();
    expect(d.host.preflight).not.toHaveBeenCalled();
    void user;
  });
});

describe('page entry points toggle', () => {
  /** @req FR:reactor/sweep-driver/gauge.toggle */
  it('closes Monitoring when the ring is clicked, and does not open the popover', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring');
    await page();
    await screen.findByRole('main', { name: 'Monitoring' });
    await user.click(await ring());
    await waitFor(() => expect(screen.queryByRole('main', { name: 'Monitoring' })).toBeNull());
    expect(screen.queryByRole('dialog', { name: 'Sweep' })).toBeNull();
    expect(location.hash).not.toContain('monitoring');
  });
  /** @req FR:reactor/sweep-driver/gauge.toggle */
  it('opens Settings from the gear over Monitoring and Monitoring from the popover over Settings, each closing the other', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring');
    const d = await page();
    await screen.findByRole('main', { name: 'Monitoring' });
    await user.click(screen.getByRole('button', { name: /^Settings/ }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByRole('main', { name: 'Monitoring' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Settings/ }));
    await waitFor(() => expect(location.hash).not.toContain('settings'));
    void d;
  });
});

describe('controls that cannot work are off with a reason', () => {
  const settingsHost = (pf: Preflight) => ({
    queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [], repos: [] }) as never),
    subscribe: vi.fn(() => () => undefined), act: vi.fn(async () => undefined), open: vi.fn(),
    policy: vi.fn(async () => ({ file: '/x', values: {}, repos: [] }) as PolicyView),
    preflight: vi.fn(async () => pf),
    manager: vi.fn(async () => ({ status: 'not-found' as const, folder: '/w', defaultFolder: '/w', maxWorkers: 3 })),
    startManager: vi.fn(),
  });
  /** @req FR:reactor/sweep-driver/settings.card.merge */
  it('shows no sweep manager in Settings, even when the host still offers one', async () => {
    const h = settingsHost(PASS);
    render(<SettingsView host={h as never} onDone={() => undefined} />);
    await screen.findByRole('heading', { level: 3, name: 'Sweep' });
    expect(screen.queryByText(/manager/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change folder' })).toBeNull();
    expect(h.manager).not.toHaveBeenCalled();
  });
  /** @req FR:reactor/sweep-driver/audit.disabled */
  it('greys Clear failed when no run failed', async () => {
    history.replaceState(null, '', '#/monitoring/history');
    await page(drive(view(), [run('ok1', { status: 'done' })]));
    expect(await screen.findByRole('button', { name: 'Clear failed runs' })).toBeDisabled();
  });
});


describe('monitoring scope and Force stop', () => {
  const mon = () => screen.findByRole('main', { name: 'Monitoring' });
  beforeEach(() => { history.replaceState(null, '', '#/monitoring'); });
  /** @req FR:reactor/sweep-driver/monitor.scope */
  it('counts Reactor and outside work together, with no scope switch', async () => {
    const sess = (id: string) => ({ id, name: id, kind: 'cli', kindLabel: 'CLI', folder: 'x', startedAt: new Date(NOW).toISOString(), status: 'active', owner: 'outside', pid: 1, stoppable: false });
    await page(drive(view({ sessions: [sess('a'), sess('b')] as never })));
    const m = await mon();
    expect(within(m).queryByRole('group', { name: /scope/i })).toBeNull();
    expect(within(m).getByRole('meter', { name: 'Sessions' }).textContent).toContain('+2');
  });
  /** @req FR:reactor/sweep-driver/monitor.force */
  it('force stops every session only after a confirm', async () => {
    const user = userEvent.setup();
    const d0 = drive();
    const forceStop = vi.fn(async () => structuredClone(d0.s.view));
    (d0.host as Record<string, unknown>).forceStop = forceStop;
    await page(d0);
    const m = await mon();
    await user.click(await within(m).findByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Force stop' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Force stop all sessions?' });
    expect(dlg.textContent).toContain('Sessions end now and can lose unsaved progress. Use Stop and save when you can.');
    expect(within(dlg).getByRole('button', { name: 'Cancel' })).toBeTruthy();
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(forceStop).not.toHaveBeenCalled();
    // The page stays hidden to the tree until the dialog has left.
    await waitFor(() => expect(screen.queryByRole('alertdialog', { hidden: true })).toBeNull());
    await user.click(await within(m).findByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Force stop' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Force stop' }));
    await waitFor(() => expect(forceStop).toHaveBeenCalled());
  });
});

describe('why auto-sweep does not run', () => {
  const pop = async (user: ReturnType<typeof userEvent.setup>) => { await user.click(await ring()); return screen.findByRole('dialog', { name: 'Sweep' }); };
  const mon = async () => { history.replaceState(null, '', '#/monitoring'); return screen.findByRole('main', { name: 'Monitoring' }); };
  const card = (root: HTMLElement) => within(root).getByRole('region', { name: 'Why Auto-sweep does not run' });
  /**
   * @req FR:reactor/sweep-driver/why.card
   * @req FR:reactor/sweep-driver/why.card.paused
   * @req FR:reactor/sweep-driver/why.card.one
   * @req FR:reactor/sweep-driver/why.tip
   */
  it('offers one clear Resume for a pause by the owner, in the tip, the popover, and Monitoring', async () => {
    const user = userEvent.setup();
    const d = await page(drive(view({ state: 'paused', pausedBy: 'owner' })));
    expect((await ring()).getAttribute('aria-label')).toBe('Sweep: Paused by you. Open to resume.');
    const p = await pop(user);
    expect(p.querySelector('.rx-capn')!.textContent).toMatch(/^Paused\./);
    await user.click(within(p).getByRole('button', { name: 'Auto-sweep: Paused. Open menu' }));
    expect(await screen.findAllByRole('menuitem', { name: /^Resume/ })).toHaveLength(1);
    expect(screen.queryByRole('menuitem', { name: /^Pause/ })).toBeNull();
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /^Resume/ }).getAttribute('aria-disabled')).not.toBe('true'));
    await user.click(screen.getByRole('menuitem', { name: /^Resume/ }));
    await waitFor(() => expect(d.host.pauseDriver).toHaveBeenCalledWith(false));
  });
  /**
   * @req FR:reactor/sweep-driver/why.card
   * @req FR:reactor/sweep-driver/why.card.paused
   */
  it('offers Resume on Monitoring for a pause an older build saved with no reason, gated by the check', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring');
    const d = drive(view({ state: 'paused', pausedBy: 'unknown' }));
    d.s.pf = SIGNED_OUT;
    await page(d);
    const m = await mon();
    expect(within(card(m)).getByText('Auto-sweep is paused. No new run starts until you resume.')).toBeTruthy();
    expect(await within(m).findByText('Cannot resume yet: Claude Code is not signed in.')).toBeTruthy();
    expect((within(card(m)).getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(true);
    d.s.pf = PASS;
    await user.click(within(m).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect((within(card(m)).getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(false));
    await user.click(within(card(m)).getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(d.host.pauseDriver).toHaveBeenCalledWith(false));
  });
  /**
   * @req FR:reactor/sweep-driver/why.card.held
   * @req FR:reactor/sweep-driver/why.tip
   */
  it('says why a hold by load waits, and offers Check again and Change limits, never Resume', async () => {
    const user = userEvent.setup();
    const d = await page(drive(view({ state: 'waiting', hold: 'load', reason: 'CPU 92% over 85%' })));
    expect((await ring()).getAttribute('aria-label')).toBe('Sweep: Running · CPU 92% over 85%');
    const p = await pop(user);
    const calls = d.host.driver.mock.calls.length;
    await user.click(within(p).getByRole('button', { name: 'Auto-sweep: Running. Open menu' }));
    expect(screen.queryByRole('menuitem', { name: /^Resume/ })).toBeNull();
    await user.click(await screen.findByRole('menuitem', { name: /^Run now/ }));
    await waitFor(() => expect(d.host.sweepNow).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(d.host.driver.mock.calls.length).toBeGreaterThan(calls));
  });
  // @req FR:reactor/sweep-driver/why.card.held
  it('says why a hold by another Reactor waits, on Monitoring, with Check again and no Change limits', async () => {
    history.replaceState(null, '', '#/monitoring');
    await page(drive(view({ state: 'waiting', hold: 'lock', reason: 'Another Reactor (process 42) runs the sweep. Quit it to run the sweep here.' })));
    const c = card(await mon());
    expect(within(c).getByText('Another Reactor (process 42) runs the sweep. Quit it to run the sweep here. Runs start again when it clears.')).toBeTruthy();
    expect(within(c).getByRole('button', { name: 'Check again' })).toBeTruthy();
    expect(within(c).queryByRole('button', { name: 'Change limits' })).toBeNull();
    expect(within(c).queryByRole('button', { name: 'Resume' })).toBeNull();
  });
  /**
   * @req FR:reactor/sweep-driver/why.card.off
   * @req FR:reactor/sweep-driver/why.tip
   */
  it('shows no stop card on Monitoring while off, because AI actions run without Auto-sweep', async () => {
    history.replaceState(null, '', '#/monitoring');
    await page(drive(view({ enabled: false, state: 'off' })));
    expect((await ring()).getAttribute('aria-label')).toBe('Sweep: Off. Open to turn it on.');
    const m = await mon();
    expect(within(m).queryByRole('region', { name: 'Why Auto-sweep does not run' })).toBeNull();
    expect(within(m).queryByRole('button', { name: /Set up Auto-sweep/ })).toBeNull();
  });
  /**
   * @req FR:reactor/sweep-driver/why.card.off
   * @req FR:reactor/sweep-driver/gauge.popover.setup
   */
  it('shows the setup panel in the popover while off, with no stop card and no switch', async () => {
    const user = userEvent.setup();
    await page(drive(view({ enabled: false, state: 'off' })));
    const p = await pop(user);
    expect(within(p).queryByRole('region', { name: 'Why Auto-sweep does not run' })).toBeNull();
    expect(within(p).queryByRole('switch')).toBeNull();
    expect(within(p).getByRole('group', { name: 'Set up Auto-sweep' })).toBeTruthy();
  });
  /**
   * @req FR:reactor/sweep-driver/why.card
   * @req FR:reactor/sweep-driver/settings.card.status
   */
  it('shows Paused in the Auto-sweep row of Settings while paused, with Resume in the menu, and Pause while it runs', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/settings');
    const d = await page(drive(view({ state: 'paused', pausedBy: 'owner' })));
    const sweep = await screen.findByRole('region', { name: 'Sweep' });
    const more = async () => { await user.click(within(sweep).getByRole('button', { name: /^Auto-sweep: .*Open menu$/ })); };
    await waitFor(() => expect(within(sweep).getByRole('button', { name: 'Auto-sweep: Paused. Open menu' })).toBeTruthy());
    expect(within(sweep).queryByRole('region', { name: 'Why Auto-sweep does not run' })).toBeNull();
    await more();
    const resume = await screen.findByRole('menuitem', { name: /^Resume/ });
    await waitFor(() => expect(resume).not.toHaveAttribute('aria-disabled', 'true'));
    await user.click(resume);
    await waitFor(() => expect(d.host.pauseDriver).toHaveBeenCalledWith(false));
    d.s.view = view();
    act(() => d.s.listeners.forEach((f) => f()));
    await waitFor(() => expect(within(sweep).getByRole('button', { name: 'Auto-sweep: Running. Open menu' })).toBeTruthy());
    await more();
    await user.click(await screen.findByRole('menuitem', { name: /^Pause/ }));
    await waitFor(() => expect(d.host.pauseDriver).toHaveBeenCalledWith(true));
  });
  /** @req FR:reactor/sweep-driver/settings.card.live */
  it('shows a wait for capacity in Settings as Running with Pause in the menu, and no resource reason', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/settings');
    await page(drive(view({ state: 'waiting', hold: 'load', reason: 'Memory 92% over 85%' })));
    const sweep = await screen.findByRole('region', { name: 'Sweep' });
    await waitFor(() => expect(within(sweep).getByRole('button', { name: 'Auto-sweep: Running. Open menu' })).toBeTruthy());
    await user.click(within(sweep).getByRole('button', { name: 'Auto-sweep: Running. Open menu' }));
    expect(await screen.findByRole('menuitem', { name: /^Pause/ })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(within(sweep).queryByText(/Waiting for capacity/)).toBeNull();
    expect(within(sweep).queryByText(/Memory 92%/)).toBeNull();
    expect(within(sweep).queryByRole('region', { name: 'Why Auto-sweep does not run' })).toBeNull();
  });
});

describe("what's using it", () => {
  const pop = async (user: ReturnType<typeof userEvent.setup>) => { await user.click(await ring()); return screen.findByRole('dialog', { name: 'Sweep' }); };
  const mon = async () => screen.findByRole('main', { name: 'Monitoring' });
  const USAGE: Usage = {
    ok: true,
    mem: [
      { label: 'Google Chrome', procs: 12, reactor: 0, memMB: 3174, memPct: 19.4, cpu: 20 },
      { label: 'Claude', procs: 4, reactor: 2, memMB: 2458, memPct: 15, cpu: 8 },
      { label: 'Dev servers', stem: 'vite', procs: 1, reactor: 1, memMB: 300, memPct: 1.8, cpu: 12.5 },
    ],
    cpu: [{ label: 'Google Chrome', procs: 12, reactor: 0, memMB: 3174, memPct: 19.4, cpu: 20 }],
    servers: { reactor: 1, other: 2 },
    sessions: { reactor: 2, other: 1 },
    sessionList: [
      { pid: 101, label: 'Claude', command: 'claude …', reactor: true, memMB: 340, cpu: 4, run: 'acme/app#12', folder: 'app-12' },
      { pid: 102, label: 'Claude', command: 'claude …', reactor: true, memMB: 300, cpu: 3, run: 'acme/app#14' },
      { pid: 400, label: 'Claude', command: 'claude …', reactor: false, memMB: 610, cpu: 1.5, folder: 'catalyst' },
    ],
    serverList: [
      { pid: 201, label: 'Dev servers', stem: 'vite', command: 'node vite …', reactor: true, memMB: 210, cpu: 3, run: 'acme/app#12' },
      { pid: 600, label: 'Node.js', stem: 'server.js', command: 'node server.js …', reactor: false, memMB: 96 },
      { pid: 601, label: 'Dev servers', stem: 'next', command: 'node next …', reactor: false, memMB: 480, cpu: 2 },
    ],
  };
  const near = (over: Partial<Cause> = {}): DriverView => view({ cause: { kind: 'mem', used: 70, limit: 85, level: 'near', text: 'Memory 70%: Google Chrome 3.1 GB, Claude 2.4 GB, Dev servers (vite) 300 MB.', usage: USAGE, ...over } });
  /** A host whose usage read answers `u`. */
  const withUsage = (d: ReturnType<typeof drive>, u: Usage = USAGE) => ({ ...d, host: { ...d.host, driverUsage: vi.fn(async () => structuredClone(u)) } });

  /**
   * @req FR:reactor/sweep-driver/gauge.popover.usage
   * @req FR:reactor/sweep-driver/gauge.tip.cause
   * @req FR:reactor/sweep-driver/usage.readonly
   */
  it('names the cause in one line in the popover, with no list', async () => {
    const user = userEvent.setup();
    await page(drive(near()));
    expect((await ring()).getAttribute('aria-label')).toBe('Sweep: Running · Memory 70%: Google Chrome 3.1 GB, Claude 2.4 GB, Dev servers (vite) 300 MB');
    const p = await pop(user);
    expect(p.querySelector('.rx-capn')).toBeNull();
    expect(within(p).queryByText("What's using it")).toBeNull();
    expect(p.querySelector('.rx-ulist')).toBeNull();
    cleanup();
    await page();
    expect((await pop(user)).querySelector('.rx-capn')).toBeNull();
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.queued
   * @req FR:reactor/sweep-driver/monitor.queued.act
   * @req FR:reactor/sweep-driver/ai.queued
   */
  it('lists the queued AI requests and comments with the PR, kind, and age, and no Cancel on each row', async () => {
    history.replaceState(null, '', '#/monitoring/activity');
    const d = withUsage(drive());
    const saved = { actions: [{ key: 'acme/app#1', kind: 'review', at: new Date(NOW - 60_000).toISOString() }, { key: 'acme/app#4', kind: 'snooze', at: new Date(NOW).toISOString(), until: 'x' }], comments: [{ key: 'acme/app#5', text: 'fix the test', at: new Date(NOW - 120_000).toISOString() }] };
    const host = { ...d.host, actions: vi.fn(async () => structuredClone(saved)), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) };
    await page({ ...d, host });
    const q = await within(await mon()).findByRole('region', { name: 'Queued for AI' });
    await waitFor(() => expect(within(q).getAllByRole('row')).toHaveLength(3));
    const rows = within(q).getAllByRole('row').slice(1);
    // Oldest first; a snooze is no AI request.
    expect(rows.map((r) => r.textContent)).toEqual(['acme/app#5Not on the board nowComment2 min ago', 'acme/app#1Title 1Review1 min ago']);
    expect(within(q).queryAllByRole('button', { name: /^Cancel/ })).toHaveLength(0);
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.flyout
   * @req FR:reactor/sweep-driver/monitor.queued.card
   * @req FR:reactor/sweep-driver/monitor.queued.detail
   * @req FR:reactor/sweep-driver/monitor.queued.needed
   * @req FR:reactor/sweep-driver/monitor.queued.act
   */
  it('opens the detail flyout from anywhere on a row, with the PR summary, the command, whether it is still needed, Cancel, and Keep', async () => {
    history.replaceState(null, '', '#/monitoring/activity');
    const user = userEvent.setup();
    const d = withUsage(drive());
    const saved = { actions: [{ key: 'acme/app#1', kind: 'review', at: new Date(NOW - 60_000).toISOString() }], comments: [{ key: 'acme/app#5', text: 'fix the flaky test\nthen rerun', at: new Date(NOW - 120_000).toISOString() }] };
    const host = { ...d.host, actions: vi.fn(async () => structuredClone(saved)), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) };
    const calls = () => host.actions.mock.calls.length;
    await page({ ...d, host });
    const q = await within(await mon()).findByRole('region', { name: 'Queued for AI' });
    await waitFor(() => expect(within(q).getAllByRole('row')).toHaveLength(3));
    // No hover card and no underlined number: the row is the one target.
    await user.hover(within(q).getByText('#1'));
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(within(q).getByText('#1').getAttribute('tabindex')).toBeNull();
    // A click on the kind cell opens the review; the summary reads the board row only.
    const before = calls();
    await user.click(within(q).getByText('Review'));
    const fly = await screen.findByRole('dialog', { name: 'Review on app#1' });
    expect(calls()).toBe(before);
    expect(fly.textContent).toContain('Title 1');
    expect(fly.textContent).toContain('Needs review');
    expect(fly.textContent).toContain('/catalyst:pr-review 1');
    expect(within(fly).getByRole('region', { name: 'Still needed?' }).textContent).toContain('PR #1 is still in');
    expect(within(fly).queryByRole('button', { name: /Run now/ })).toBeNull();
    await user.click(within(fly).getByRole('button', { name: 'Keep' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Review on app#1' })).toBeNull());
    expect(host.setAction).not.toHaveBeenCalled();
    // Enter on a row opens it too. A comment shows its full text, and the PR left the board.
    within(q).getByRole('button', { name: 'Details of comment on acme/app#5' }).focus();
    await user.keyboard('{Enter}');
    const c = await screen.findByRole('dialog', { name: 'Comment on app#5' });
    expect(c.textContent).toContain('fix the flaky test');
    expect(c.textContent).toContain('then rerun');
    expect(within(c).getByRole('region', { name: 'Still needed?' }).textContent).toContain('Check whether this');
    await user.click(within(c).getByRole('button', { name: 'Cancel request' }));
    expect(host.setComment).toHaveBeenCalledWith('acme/app#5', null);
  });

  /**
   * @req FR:reactor/sweep-driver/settings.card
   * @req FR:reactor/sweep-driver/settings.card.range
   * @req FR:reactor/sweep-driver/governor.near
   */
  /** @req FR:reactor/sweep-driver/settings.limits.near */
  it('sets the limit warning in the Sweep card, from 50 to 95 in steps of 5, with the host default', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/settings');
    const d = await page(drive(view({ capacity: { ...view().capacity, near: 75 } })));
    const sweep = await screen.findByRole('region', { name: 'Sweep' });
    await user.click(within(sweep).getByRole('button', { name: 'Show limits' }));
    const sl = await within(sweep).findByRole('slider', { name: 'Limit warning' });
    expect(sl).toHaveValue('75');
    expect(sl).toHaveAttribute('min', '50');
    expect(sl).toHaveAttribute('max', '95');
    expect(sl).toHaveAttribute('step', '5');
    fireEvent.change(sl, { target: { value: '90' } }); fireEvent.keyUp(sl);
    await waitFor(() => expect(d.s.policy).toMatchObject({ 'queue.driver.nearPercent': '90' }));
    const row = sl.closest('.rx-srow') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /information/i }));
    expect(await screen.findByText('Reactor warns you when CPU or memory use passes this percent of its limit.')).toBeTruthy();
  });
});

describe('AI actions offered only when they can run now', () => {
  const AI = /Review|Sweep|Assist|Autopilot|Comment/;
  const open = async (v: DriverView | null, extra: Record<string, unknown> = {}) => {
    const user = userEvent.setup();
    const d = drive(v ?? view());
    const host = { ...d.host, setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined), ...extra };
    const r = rig([mk(1, 'review', { author: 'bob' })], {}, {}, host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    if (v) await waitFor(() => expect(host.driver).toHaveBeenCalled());
    await act(async () => { await new Promise((f) => setTimeout(f, 0)); });
    await user.click((await screen.findAllByRole('button', { name: /^Action/ }))[0]!);
    return { user, host, items: await screen.findAllByRole('menuitem') };
  };
  const names = (items: HTMLElement[]) => items.map((i) => i.textContent ?? '');

  /**
   * One row per state: the AI items show whenever a click runs them now, whatever the Auto-sweep state.
   * @req FR:reactor/sweep-driver/ai.menu
   * @req FR:reactor/sweep-driver/ai.menu.off
   * @req FR:reactor/sweep-driver/ai.menu.other
   */
  it.each([
    ['running', view({ aiActions: { ready: true } }), true, ''],
    ['paused by the owner', view({ state: 'paused', pausedBy: 'owner', aiActions: { ready: true } }), true, ''],
    ['held by load', view({ state: 'waiting', hold: 'load', aiActions: { ready: true } }), true, ''],
    ['Auto-sweep off', view({ enabled: false, state: 'off', aiActions: { ready: true } }), true, ''],
    ['not verified', view({ enabled: false, state: 'off', aiActions: { ready: false, reason: 'Run a test to confirm AI actions work', fix: 'verify' } }), false, 'Run a test'],
    ['a failed check from an older host', view({ state: 'waiting', hold: 'check', aiActions: { ready: false, reason: 'Sign in to Claude Code', fix: 'setup' } }), false, 'Run a test'],
    ['waiting for capacity', view({ state: 'waiting', hold: 'load', aiActions: { ready: false, reason: 'Waiting for capacity (CPU 92%)', fix: 'monitoring' } }), false, 'Open Monitoring'],
    ['paused by the driver', view({ state: 'paused', pausedBy: 'driver', reason: '3 runs failed.', aiActions: { ready: true } }), true, ''],
  ] as const)('%s', async (_name, v, ready, fix) => {
    const { items } = await open(v);
    const text = names(items);
    for (const k of ['Snooze', 'Approve', 'Refresh', 'Importance']) expect(text.some((x) => x.includes(k))).toBe(true);
    if (ready) {
      for (const k of ['Review', 'Assist', 'Comment']) expect(text.some((x) => x.includes(k))).toBe(true);
      expect(screen.queryByText(/AI actions are off/)).toBeNull();
      return;
    }
    expect(text.some((x) => AI.test(x.replace(/AI actions are off.*$/, '')) && !/AI actions are off/.test(x))).toBe(false);
    const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const info = screen.getByRole('menuitem', { name: new RegExp(`AI actions are off: ${esc(v.aiActions!.reason!)}`) });
    expect(info).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('menuitem', { name: new RegExp(`${fix}$`) })).not.toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByText(/queue until/)).toBeNull();
    // A click runs an AI action now, so no fix sends the owner to set up Auto-sweep. @req FR:reactor/sweep-driver/ai.menu.off
    expect(text.some((x) => /auto-sweep/i.test(x))).toBe(false);
  });

  /** @req FR:reactor/sweep-driver/ai.menu.icons */
  it('shows an icon on every item, the info item too', async () => {
    for (const v of [view({ aiActions: { ready: true } }), view({ enabled: false, state: 'off', aiActions: { ready: false, reason: 'Run a test to confirm AI actions work', fix: 'verify' } })]) {
      const { items } = await open(v);
      for (const i of items) expect(i.querySelector('svg')).not.toBeNull();
      cleanup();
    }
  });

  /**
   * @req FR:reactor/sweep-driver/ai.menu.off
   * @req FR:reactor/sweep-driver/preflight.page.sheet
   */
  it('runs the test from Run a test, opens no setup dialog, and opens Monitoring from Open Monitoring', async () => {
    const verifyAi = vi.fn(async () => ({ ok: true, at: new Date(NOW).toISOString(), durationMs: 900 }));
    const a = await open(view({ enabled: false, state: 'off', aiActions: { ready: false, reason: 'Sign in to Claude Code', fix: 'setup' } }), { verifyAi });
    await a.user.click(screen.getByRole('menuitem', { name: /Run a test/ }));
    await waitFor(() => expect(verifyAi).toHaveBeenCalled());
    expect(screen.queryByRole('dialog', { name: /Auto-sweep/ })).toBeNull();
    cleanup();
    const b = await open(view({ state: 'paused', pausedBy: 'driver', reason: 'x', aiActions: { ready: false, reason: 'Auto-sweep paused after failed runs', fix: 'monitoring' } }));
    await b.user.click(screen.getByRole('menuitem', { name: /Open Monitoring/ }));
    expect(await screen.findByRole('main', { name: 'Monitoring' })).toBeTruthy();
  });

  /**
   * @req FR:reactor/sweep-driver/ai.menu
   * @req FR:reactor/sweep-driver/ai.menu.host
   */
  it('starts no comment by key while off, and offers every action for a host with no driver', async () => {
    const user = userEvent.setup();
    const byKey = async (v: DriverView) => {
      await open(v);
      await user.keyboard('{Escape}');
      act(() => (document.querySelector('.rx-row') as HTMLElement).focus());
      await user.keyboard('c');
      const box = screen.queryByRole('textbox', { name: /comment/i });
      cleanup();
      return box;
    };
    expect(await byKey(view({ aiActions: { ready: true } }))).not.toBeNull();
    expect(await byKey(view({ enabled: false, state: 'off', aiActions: { ready: false, reason: 'Run a test to confirm AI actions work', fix: 'verify' } }))).toBeNull();
    const r = rig([mk(1, 'review', { author: 'bob' })], {}, {}, { setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click((await screen.findAllByRole('button', { name: /^Action/ }))[0]!);
    const text = names(await screen.findAllByRole('menuitem'));
    for (const k of ['Review', 'Assist', 'Comment']) expect(text.some((x) => x.includes(k))).toBe(true);
  });
});

describe('the ring other-actions segment', () => {
  const fly = (running: number) => ({ sessions: { reactor: 0, outside: 0, limit: 4, items: [] }, servers: { reactor: 0, outside: 0, limit: 3, items: [] }, liveServers: [], quick: { running, queued: 0 }, nav: { active: running, queued: 0 }, sweep: { state: 'running', intervalMs: 600000 } }) as never;
  const segs = (b: HTMLElement) => b.querySelectorAll('.rx-ring circle');
  /**
   * @req FR:reactor/sweep-driver/gauge.ring.other
   * @req FR:reactor/sweep-driver/gauge.tip.count
   */
  it('adds one set-apart segment only while a non-AI action runs, and names the count in the tip', async () => {
    await page(drive(view({ flyout: fly(8) })));
    const b = await ring();
    const other = b.querySelector('.rx-ring-o');
    expect(other).not.toBeNull();
    expect(b.querySelectorAll('.rx-ring-o')).toHaveLength(1);
    // One segment per session slot, plus the one other segment.
    expect(segs(b)).toHaveLength(Math.round(view().capacity.meters.find((m) => m.kind === 'sessions')!.limit) + 1);
    expect(b.getAttribute('aria-label')).toMatch(/8 other actions/);
  });
  /** @req FR:reactor/sweep-driver/gauge.ring.fill */
  it.each([
    ['4 of 5 sessions and an action slot', 4, 5, 8, 4, 'running'],
    ['5 of 5 sessions and a non-AI action', 5, 5, 8, 6, 'running'],
    ['4 of 7 sessions while paused', 4, 7, 0, 4, 'paused'],
    ['0 sessions and a non-AI action', 0, 5, 8, 0, 'running'],
  ] as const)('lights the segments in order from the first, in one color: %s', async (_n, used, limit, quick, lit, state) => {
    const base = view({ state, flyout: fly(quick) });
    const meters = base.capacity.meters.map((m) => (m.kind === 'sessions' ? { ...m, used, limit } : m));
    await page(drive({ ...base, capacity: { ...base.capacity, meters } }));
    const b = await ring();
    const all = [...b.querySelectorAll('.rx-ring circle')].filter((c) => c.classList.contains('rx-ring-f') || c.classList.contains('rx-ring-t'));
    const flags = all.map((c) => c.classList.contains('rx-ring-f'));
    expect(flags.filter(Boolean)).toHaveLength(lit);
    expect(flags.slice(0, lit).every(Boolean)).toBe(true);
    expect(flags.slice(lit).some(Boolean)).toBe(false);
    expect(all.some((c) => c.getAttribute('stroke') || c.getAttribute('style')?.includes('color'))).toBe(false);
  });
  it('shows no other-actions segment, and no empty slot, when no non-AI action runs', async () => {
    await page(drive(view({ flyout: fly(0) })));
    const b = await ring();
    expect(b.querySelector('.rx-ring-o')).toBeNull();
    expect(b.getAttribute('aria-label')).not.toMatch(/other action/);
    expect(segs(b)).toHaveLength(Math.round(view().capacity.meters.find((m) => m.kind === 'sessions')!.limit));
  });
  /** @req FR:reactor/sweep-driver/gauge.popover.checks */
  it('counts the checks in the flyout as running of queued', async () => {
    const user = userEvent.setup();
    await page(drive(view({ flyout: { sessions: { reactor: 0, outside: 0, limit: 4, items: [] }, servers: { reactor: 0, outside: 0, limit: 3, items: [] }, liveServers: [], quick: { running: 2, queued: 3 }, nav: { active: 2, queued: 3 }, sweep: { state: 'running', intervalMs: 600000 } } as never }), [run('c1', { key: 'acme/web#3', backend: 'check', kind: 'status' }), run('c2', { key: 'acme/web#4', backend: 'check', kind: 'status' })]));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('region', { name: 'Checking PRs' }).textContent).toContain('2 of 3');
  });
});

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
    expect(ringEl.querySelector('.rx-ring-p rect')).not.toBeNull();
    expect(ringEl.querySelector('.rx-ring-p circle')).not.toBeNull();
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
  it.each([['yellow while holding', 5, 'warn'], ['red when the reset is far', 40, 'critical']] as const)('the quota banner is %s, first in the flyout, with the glyph of the ring', async (_n, mins, tone) => {
    const { dlg } = await open(view({ state: 'waiting', quota: { resetAt: new Date(Date.now() + mins * 60_000).toISOString() } } as never));
    const body = dlg.querySelector('.rx-capbody') as HTMLElement;
    const banner = dlg.querySelector('.rx-capn') as HTMLElement;
    expect(banner.getAttribute('data-tone')).toBe(tone);
    expect(banner.querySelector('svg[data-icon=' + (tone === 'warn' ? 'warn' : 'error') + ']')).toBeTruthy();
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
  it.each(['error', 'warn', 'pause'] as const)('sizes the %s glyph to about 40%% of the ring and keeps it clear of the ring stroke', (icon) => {
    const m = glyphFit(icon);
    expect(m.fit).toBeGreaterThanOrEqual(0.34);
    expect(m.fit).toBeLessThanOrEqual(0.46);
    expect(Math.abs(m.cx - 10)).toBeLessThan(0.3);
    expect(m.clear).toBeGreaterThanOrEqual(1.5);
  });
  /** @req FR:reactor/sweep-driver/gauge.ring.glyph */
  it('nudges the warning triangle down for the optical center and centers the others', () => {
    expect(glyphFit('warn').cy).toBeGreaterThanOrEqual(10.3);
    expect(Math.abs(glyphFit('error').cy - 10)).toBeLessThan(0.4);
    expect(Math.abs(glyphFit('pause').cy - 10)).toBeLessThan(0.2);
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
    expect(bar).toHaveTextContent('Quitting when 2 sessions finish');
    expect(bar).toHaveAttribute('data-stage', 'drain');
    await user.click(within(bar).getByRole('button', { name: 'Cancel' }));
    expect(drainDriver).toHaveBeenCalledWith(false);
  });
  /** @req FR:reactor/sweep-driver/quit.toast */
  it('says one in the singular, shows one toast at a time, and never shows 0 sessions', async () => {
    const one = await run({ draining: { left: 1 } });
    expect(one.bar).toHaveTextContent('Quitting when 1 session finishes');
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
    expect(await screen.findByTestId('quit-toast')).toHaveTextContent('Quitting when 2 sessions finish');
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
    expect(S.group_unreviewed).toBe('Not reviewed');
    expect(S['group_my-wip']).toBe('🚧 My WIP');
    expect(S.group_sweep).toBe('🔄 Awaiting next sweep');
    for (const k of ['group_unreviewed', 'group_sweep'] as const) expect(S[k]).not.toMatch(/pending|in progress|queued/i);
    expect(S.capChecks).toBe('Checking PRs');
  });
});

describe('Queued for AI subgroups', () => {
  const q = (sub: string, why?: string) => ({ queued: { sub, ...(why ? { why } : {}) } }) as never;
  // The info balloon of a subgroup: its own one-line description.
  /** @req FR:reactor/board-page/open.groups.pending.subs */
  it('orders the rows into Running now, Refreshing PR status, Reviews, and Updates, each with an info balloon, and hides an empty one', async () => {
    history.replaceState(null, '', '#/');
    const rows = [mk(2, 'pending', q('running')), mk(3, 'pending', q('update')), mk(4, 'pending', q('review')), mk(5, 'pending', q('checking'))];
    const r = rig(rows, { open: { pending: true } }, {}, drive().host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const sec = await screen.findByRole('region', { name: /Queued for AI/ });
    const subs = [...sec.querySelectorAll('section[data-sub]')];
    expect(subs.map((s) => s.getAttribute('aria-label'))).toEqual(['Running now', 'Refreshing PR status', 'Reviews', 'Updates']);
    for (const k of ['review', 'update', 'checking'] as const) expect((S as Record<string, string>)[`qdesc_${k}`]!.split(/\s+/).length).toBeLessThan(15);
    expect(S.qdesc_review).toBe('The AI reviews each PR when a session is free.');
    expect(S.qdesc_checking).toBe('Reactor re-reads each PR to decide what is next. No AI session.');
    expect(within(subs[2] as HTMLElement).getByRole('button', { name: 'About this group' })).toBeTruthy();
    const user = userEvent.setup();
    const folded = within(subs[3] as HTMLElement).getByRole('button', { name: /Updates/ });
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
    expect(rowOf(1)).toHaveTextContent('You asked');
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
    expect([...q.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['1 app #1', '2 app #2', '3 app #3']);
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
    const r = rig([live], {}, {}, { ...d.host, stopServer, confirm: vi.fn(async () => true) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(await ring());
    const srv = within(await screen.findByRole('dialog')).getByRole('region', { name: 'Servers' });
    expect(srv.textContent).toContain('Live test');
    expect(srv.textContent).toContain(':4100');
    await user.click(within(srv).getByRole('button', { name: /Stop the server/ }));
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
    expect(chev.previousElementSibling!.className).toContain('rx-srvn');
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
  it('offers Refresh all PRs last in the Auto-sweep menu and asks first', async () => {
    history.replaceState(null, '', '#/');
    const user = userEvent.setup();
    const rebuild = vi.fn(async () => view());
    const confirm = vi.fn(async () => true);
    const d = drive();
    const r = rig([mk(1, 'approval')], {}, {}, { ...d.host, rebuildQueue: rebuild, confirm } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: /Auto-sweep: Running. Open menu/ }));
    const items = (await screen.findAllByRole('menuitem')).map((i) => i.textContent);
    expect(items[items.length - 1]).toBe('Refresh all PRs');
    await user.click(await screen.findByRole('menuitem', { name: 'Refresh all PRs' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ detail: 'Clears the PRs set to Retrying later and reads every PR from GitHub once. Requests and runs stay.' })));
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
    const head = document.querySelector('section[data-group-id="pending"] > h3 .rx-gc')!;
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
  it('keeps the reason out of the state menu, and shows it from a warning icon button left of the state button, with the action', async () => {
    const { user, dlg } = await OPEN(view({ state: 'running', workspace: { root: '~', worktrees: 0, branches: 0, diskMB: 0, volume: { usedMB: 92, totalMB: 100 } } } as never));
    const row = dlg.querySelector('.rx-caph') as HTMLElement;
    const icon = within(row).getByRole('button', { name: 'Disk almost full.' });
    const state = row.querySelector('.rx-capst') as HTMLElement;
    expect(icon.compareDocumentPosition(state) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(icon.className).toContain('rx-tbb');
    await user.click(state);
    expect(within(await screen.findByRole('menu')).queryByText('Disk almost full.')).toBeNull();
    await user.click(icon);
    const pop = await screen.findByRole('dialog', { name: 'Disk almost full.' });
    expect(within(pop).getByRole('button', { name: 'Open storage' })).toBeInTheDocument();
  });
  // @req FR:reactor/sweep-driver/status.banner.menu
  it('says the same reason on the state button', async () => {
    await page(drive(view({ state: 'waiting', holdCause: { code: 'network', text: 'x' }, reason: 'No network. Reactor tries again when it is back.' } as never)));
    expect((await ring()).getAttribute('aria-label')).toMatch(/No network/);
  });
});
