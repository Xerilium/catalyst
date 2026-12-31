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
  // @req FR:reactor/sweep-driver/status.defaults.label
  // @req FR:reactor/sweep-driver/status.defaults.state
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
    expect(items.map((i) => i.textContent)).toEqual(['Start sweep', 'Refresh', 'Refresh all', 'Pause', 'Finish current work, then stop', 'Stop and save', 'Settings']);
    await user.click(items[4]!);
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
    expect((await screen.findAllByRole('menuitem')).map((i) => i.textContent)).toEqual(['Start sweep', 'Refresh', 'Refresh all', 'Start', 'Settings']);
  });

  /** @req FR:reactor/sweep-driver/gauge.popover.order @req FR:reactor/sweep-driver/gauge.popover.servers @req FR:reactor/sweep-driver/gauge.popover.checks */
  it('orders Checking PRs, Local sessions, Cloud sessions, Servers, Queue, then the meters, and lists a server with its repo, PR, title, tests and link', async () => {
    const user = userEvent.setup();
    const live = mk(9, 'live-active', { server: 'http://localhost:4100', steps: ['a', 'b', 'c'] }, { repo: 'acme/web', title: 'Add search' });
    const d = drive(view({ checksQueued: 3 }), [run('l1'), run('k1', { key: 'acme/web#8', kind: 'status', backend: 'check' }), run('c1', { key: 'acme/api#5', backend: 'cloud' })]);
    const r = rig([live, mk(1, 'review')], {}, {}, d.host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    const names = [...dlg.querySelectorAll('section[aria-label], .rx-kpib')].map((e) => e.getAttribute('aria-label') ?? 'meters');
    expect(names).toEqual(['Checking PRs', 'Local sessions', 'Cloud sessions', 'Servers', 'Queue', 'meters']);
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
    expect(within(dlg).getByRole('region', { name: 'Checking PRs' }).textContent).not.toMatch(/\d of \d/);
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
    await waitFor(() => expect(dlg.contains(document.activeElement)).toBe(true));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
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
      'Start sweep',
      'Refresh',
      'Refresh all',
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
    expect(await screen.findAllByRole('menuitem')).toHaveLength(7);
    expect(screen.getByRole('menuitem', { name: /^Start sweep/ })).not.toHaveAttribute('aria-disabled', 'true');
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

  /** @req FR:reactor/actions/loop.timeout */
  it('edits the Loop time limit as the run time limit is edited: 120 by default, 5 to 1440, saved to queue.loop.timeoutMin, with its balloon', async () => {
    const user = userEvent.setup();
    const r = await open();
    await limits(user);
    const f = screen.getByRole('slider', { name: 'Loop time limit' });
    const peer = screen.getByRole('slider', { name: 'Stop a run after' });
    expect(f).toHaveValue('120');
    expect(f).toHaveAttribute('min', '5');
    expect(f.className).toBe(peer.className);
    expect(f.closest('.rx-lim')?.className ?? '').toBe(peer.closest('.rx-lim')?.className ?? '');
    slide('Loop time limit', '90');
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.loop.timeoutMin': '90' }));
  });

  /** @req FR:reactor/sweep-driver/settings.card.quick */
  it('edits Status checks at once as a slider of 1 to 12 with an Auto switch in its row: Auto locks the slider and the value reads Auto (n)', async () => {
    const user = userEvent.setup();
    const r = await open();
    await limits(user);
    const auto = screen.getByRole('switch', { name: 'Auto: Status checks at once' });
    expect(auto).toBeChecked();
    const f = screen.getByRole('slider', { name: 'Status checks at once' });
    expect(f).toBeDisabled();
    expect(f).toHaveAttribute('min', '1');
    expect(f).toHaveAttribute('max', '12');
    expect(screen.getByText('Auto (3)')).toBeInTheDocument();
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

