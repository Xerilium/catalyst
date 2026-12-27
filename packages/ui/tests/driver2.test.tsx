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
    await user.click(within(fly).getByRole('button', { name: 'Open app 7 on GitHub' }));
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
    expect(rows.map((r) => r.textContent)).toEqual(['acme/app 5Not on the board nowMessage agent2 min ago', 'acme/app 1Title 1Review1 min ago']);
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
    await user.hover(within(q).getByText('acme/app 1'));
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(within(q).getByText('acme/app 1').getAttribute('tabindex')).toBeNull();
    // A click on the kind cell opens the review; the summary reads the board row only.
    const before = calls();
    await user.click(within(q).getByText('Review'));
    const fly = await screen.findByRole('dialog', { name: 'Review on app#1' });
    expect(calls()).toBe(before);
    expect(fly.textContent).toContain('Title 1');
    expect(fly.textContent).toContain('Needs review');
    expect(fly.textContent).toContain('/catalyst:pr-review 1');
    expect(within(fly).getByRole('region', { name: 'Still needed?' }).textContent).toContain('app 1 is still in');
    expect(within(fly).queryByRole('button', { name: /Run now/ })).toBeNull();
    await user.click(within(fly).getByRole('button', { name: 'Keep' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Review on app#1' })).toBeNull());
    expect(host.setAction).not.toHaveBeenCalled();
    // Enter on a row opens it too. A comment shows its full text, and the PR left the board.
    within(q).getByRole('button', { name: 'Details of message agent on acme/app#5' }).focus();
    await user.keyboard('{Enter}');
    const c = await screen.findByRole('dialog', { name: 'Message agent on app#5' });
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
      for (const k of ['Review', 'Assist', 'Message']) expect(text.some((x) => x.includes(k))).toBe(true);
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
      const box = screen.queryByRole('textbox', { name: /message agent/i });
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
    for (const k of ['Review', 'Assist', 'Message']) expect(text.some((x) => x.includes(k))).toBe(true);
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


/** @req FR:reactor/sweep-driver/breaker.fatal.github-signin */
describe('a hold for a GitHub sign-in that expired', () => {
  const held = () => view({ state: 'waiting', holdCause: { code: 'signin', text: 'GitHub sign-in expired. Run gh auth login.' } });
  it('shows the cause in the flyout with one Check again that asks the host to read again', async () => {
    const user = userEvent.setup();
    const d = drive(held());
    const post = vi.fn(async () => ({}));
    await page({ ...d, host: { ...d.host, post } } as never);
    await user.click(await ring());
    const pop = await screen.findByRole('dialog', { name: 'Sweep' });
    expect(within(pop).getByText('GitHub sign-in expired. Run gh auth login.')).toBeTruthy();
    const again = within(pop).getAllByRole('button', { name: 'Check again' });
    expect(again).toHaveLength(1);
    await user.click(again[0]!);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/refresh'));
  });
});
