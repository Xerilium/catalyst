import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueuePage, SettingsView, type DriverView, type PolicyView, type Run } from '../src';
import type { Cause, Preflight, Usage } from '../src/capacity';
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
const ring = () => screen.findByRole('button', { name: /Running|not set up|Paused|Waiting for capacity/ });

beforeEach(() => { localStorage.clear(); history.replaceState(null, '', '/'); });
afterEach(() => { vi.useRealTimers(); });

describe('the capacity gauge', () => {
  /**
   * @req FR:reactor/sweep-driver/gauge.ring
   * @req FR:reactor/sweep-driver/gauge.tip
   * @req FR:reactor/sweep-driver/gauge.ring.glyph
   */
  it('shows a ring in the rail footer, labelled with the tip and the state, with text beside it', async () => {
    await page();
    const b = await ring();
    expect(b.getAttribute('aria-label')).toBe('Sessions: 2 of 3 · CPU 41%. Running');
    expect(b.getAttribute('aria-haspopup')).toBe('dialog');
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(b.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(b.textContent).toContain('Capacity 2/3');
    expect(b.querySelector('.rx-ring')?.getAttribute('data-tone')).toBe('ok');
  });

  /**
   * @req FR:reactor/sweep-driver/gauge.ring.state
   * @req FR:reactor/sweep-driver/gauge.ring.tone
   * @req FR:reactor/sweep-driver/gauge.ring.glyph
   */
  it('draws a dashed ring when off, a pause glyph when paused or held, and says so in words', async () => {
    const off = await page(drive(view({ enabled: false, state: 'off' })));
    const b = await ring();
    expect(b.getAttribute('aria-label')).toBe('Auto-run is not set up. Open to set it up.');
    expect(b.querySelector('.rx-ring-t')?.getAttribute('stroke-dasharray')).toBeTruthy();
    expect(b.querySelector('.rx-ring-p')).toBeNull();
    off.s.view = view({ state: 'waiting', reason: 'CPU 92% over 85%' });
    fireEvent.click(await screen.findByRole('button', { name: /not set up/ }));
    act(() => off.s.listeners.forEach((f) => f()));
    const held = await screen.findByRole('button', { name: 'Waiting for capacity: CPU 92% over 85%. Runs start again by themselves.' });
    expect(held.querySelector('.rx-ring-p')).not.toBeNull();
    expect(held.querySelector('.rx-ring')?.getAttribute('data-tone')).toBe('held');
  });

  /** @req FR:reactor/sweep-driver/gauge.ring.tone */
  it('turns warn from 70% and limit at 100%', async () => {
    const d = await page(drive(view({ capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 7, limit: 10 }, { kind: 'cpu', used: 1, limit: 80 }] } })));
    expect((await ring()).querySelector('.rx-ring')?.getAttribute('data-tone')).toBe('warn');
    d.s.view = view({ capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 3, limit: 3 }] } });
    act(() => d.s.listeners.forEach((f) => f()));
    await waitFor(() => expect(screen.getByRole('button', { name: /Running/ }).querySelector('.rx-ring')?.getAttribute('data-tone')).toBe('limit'));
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
    const dlg = await screen.findByRole('dialog', { name: 'Auto-run' });
    expect(b.getAttribute('aria-expanded')).toBe('true');
    expect(within(dlg).queryByRole('switch')).toBeNull();
    await waitFor(() => expect(within(dlg).getByRole('button', { name: 'Pause all' })).toHaveFocus());
    expect(within(dlg).getByRole('status').textContent).toBe('Running');
    expect(dlg.textContent).toContain('Sessions 2/3 · Servers 1/2');
    expect(dlg.textContent).toContain('CPU 41% · Memory 58%');
    const row = within(dlg).getByRole('listitem');
    for (const w of ['acme/app#12'.replace('acme/', ''), 'review', 'abcdef', '3 min ago', '12%', '340 MB', 'Running']) expect(row.textContent).toContain(w);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(b).toHaveFocus();
  });

  /**
   * @req FR:reactor/sweep-driver/gauge.popover.setup
   * @req FR:reactor/sweep-driver/gauge.popover.switch
   * @req FR:reactor/sweep-driver/preflight.page
   */
  it('is a setup panel while not set up, with each check, and starts Auto-run once every check passes', async () => {
    const user = userEvent.setup();
    const d = await page(drive(view({ enabled: false, state: 'off' })));
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog', { name: 'Auto-run' });
    expect(dlg.querySelector('.rx-caph [role=status]')?.textContent).toBe('Not set up');
    expect(within(dlg).queryByRole('switch')).toBeNull();
    expect(within(dlg).queryByRole('region', { name: 'Why auto-run does not run' })).toBeNull();
    const setup = within(dlg).getByRole('group', { name: 'Set up auto-run' });
    expect(await within(setup).findByText('Claude Code is installed')).toBeTruthy();
    await user.click(await within(setup).findByRole('button', { name: 'Start auto-run' }));
    await waitFor(() => expect(d.host.policy).toHaveBeenCalledWith({ 'queue.agent.auto': 'true' }));
    expect(screen.queryByRole('heading', { level: 2, name: 'Settings' })).toBeNull();
  });

  /** @req FR:reactor/sweep-driver/gauge.popover.stop */
  it('stops one run, and pauses and resumes them all', async () => {
    const user = userEvent.setup();
    const d = await page();
    await user.click(await ring());
    const dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: 'Stop abcdef' }));
    expect(d.host.stopRun).toHaveBeenCalledWith('abcdef123');
    await user.click(within(dlg).getByRole('button', { name: 'Pause all' }));
    expect(d.host.pauseDriver).toHaveBeenCalledWith(true);
    await user.click(await within(dlg).findByRole('button', { name: 'Resume' }));
    expect(d.host.pauseDriver).toHaveBeenCalledWith(false);
  });

  /** @req FR:reactor/sweep-driver/gauge.popover.list */
  it('says nothing runs when no run is active', async () => {
    const user = userEvent.setup();
    await page(drive(view(), [run('x1', { status: 'done' })]));
    await user.click(await ring());
    expect(await screen.findByText('Nothing running')).toBeTruthy();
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
    expect(screen.queryByRole('button', { name: /Capacity|Running/ })).toBeNull();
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
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Open monitoring' }));
    expect(await screen.findByRole('main', { name: 'Monitoring' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Monitoring');
    await user.click(screen.getByRole('button', { name: 'Back to the board' }));
    await waitFor(() => expect(screen.queryByRole('main', { name: 'Monitoring' })).toBeNull());
  });

  /** @req FR:reactor/sweep-driver/monitor.meters */
  it('shows a meter per metric with its value, limit, and a history line', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring');
    await page();
    await screen.findByRole('main', { name: 'Monitoring' });
    const cpu = await screen.findByRole('meter', { name: 'CPU' });
    expect(cpu.getAttribute('aria-valuenow')).toBe('41');
    expect(cpu.getAttribute('aria-valuemax')).toBe('80');
    expect(cpu.getAttribute('aria-valuetext')).toBe('41% of 80%');
    expect(screen.getAllByRole('meter')).toHaveLength(4);
    expect(screen.getByRole('meter', { name: 'Sessions' }).getAttribute('aria-valuetext')).toBe('2 of 3');
    expect(cpu.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(cpu.querySelector('polyline')).not.toBeNull();
    void user;
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.procs.active
   * @req FR:reactor/sweep-driver/monitor.procs.once
   * @req FR:reactor/sweep-driver/monitor.table
   */
  it('lists each active run once, in Sessions with Stop, and each finished run in History only', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring');
    const d = await page(drive(view(), [run('abcdef123'), run('zzz999', { status: 'done', key: 'acme/app#9' })]));
    const ses = await screen.findByRole('region', { name: 'Sessions' });
    const table = within(ses).getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Session', 'Folder', 'Kind', 'Started by', 'Age', 'CPU', 'Memory', 'Status', 'Stop']);
    expect(within(table).getAllByRole('columnheader').every((h) => h.getAttribute('scope') === 'col')).toBe(true);
    expect(within(table).getAllByRole('button', { name: /^Stop / })).toHaveLength(1);
    expect(table.textContent).not.toContain('app#9');
    const hist = screen.getByRole('list', { name: 'History' });
    expect(hist.textContent).toContain('app#9');
    expect(hist.textContent).not.toContain('app#12');
    await user.click(within(table).getByRole('button', { name: 'Stop abcdef' }));
    expect(d.host.stopRun).toHaveBeenCalledWith('abcdef123');
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.log
   * @req FR:reactor/sweep-driver/monitor.table.chips
   */
  it('logs each hold, pause, and resume in History, and filters by chip', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring');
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

describe('the Auto-run card', () => {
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
  it('is one card with the Auto-run status row, a one-line summary of the limits while folded, and the limits as sliders with readouts', async () => {
    const user = userEvent.setup();
    await open();
    expect(screen.getAllByRole('heading', { level: 3 }).filter((h) => /Sweep|manager|Auto-run/i.test(h.textContent ?? '')).map((h) => h.textContent)).toEqual(['Sweep']);
    expect(screen.queryByRole('switch', { name: /Auto-run|automatically/ })).toBeNull();
    expect(screen.getByTestId('limits-summary').textContent).toBe('3 sessions · 2 servers · CPU 80% · Memory 85% · 2 retries');
    expect(screen.queryByRole('slider', { name: 'Max sessions' })).toBeNull();
    await limits(user);
    expect(screen.queryByTestId('limits-summary')).toBeNull();
    for (const [name, v] of [['Max sessions', '3'], ['Max servers', '2'], ['CPU limit', '80'], ['Memory limit', '85'], ['Max retries', '2'], ['Pause after failures', '3']] as const) {
      expect(screen.getByRole('slider', { name })).toHaveValue(v);
    }
    expect(screen.getByLabelText('CPU limit value')).toHaveTextContent('80%');
  });

  /**
   * @req FR:reactor/sweep-driver/settings.card.status
   * @req FR:reactor/board-page/look.controls.info
   * @req FR:reactor/sweep-driver/settings.card.on
   */
  it('shows Not set up with one Turn on button, turns Auto-run on when the check passes, and says what Auto-run does in a tooltip', async () => {
    const user = userEvent.setup();
    const r = await open();
    const row = screen.getByText('Auto-run', { selector: '.rx-autol *, .rx-autol' }).closest('.rx-acrow') as HTMLElement;
    expect(within(row).getByRole('status')).toHaveTextContent('Not set up');
    // The words show on hover, with no click, and go when the pointer leaves. @req FR:reactor/board-page/look.controls.info
    const info = within(row).getByRole('button', { name: /information/i });
    await user.hover(info);
    expect(await screen.findByText(/Runs the queued AI actions \(Review, Sweep, and Update\) on your PRs/)).toBeTruthy();
    await user.unhover(info);
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    // Keyboard focus shows them too, and Esc closes them.
    await user.keyboard('{Shift}');
    info.focus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent(/Runs the queued AI actions/);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    info.blur();
    // A click or tap shows them as well.
    await user.click(info);
    expect(await screen.findByText(/Runs the queued AI actions/)).toBeTruthy();
    // One button, no steps: the folder and the manager wait behind Details.
    expect(within(row).getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Turn on']);
    expect(screen.queryByRole('group', { name: 'Set up auto-run' })).toBeNull();
    expect(r.puts).not.toContainEqual({ 'queue.agent.auto': 'true' });
    await user.click(within(row).getByRole('button', { name: 'Turn on' }));
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.auto': 'true' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  /** @req FR:reactor/sweep-driver/settings.card.slider */
  it('puts each helper in an info icon with a tooltip, and no helper text beside a control', async () => {
    const user = userEvent.setup();
    await open();
    await limits(user);
    // The words stay hidden until hover or focus; the tooltip keeps them in the page only for its description.
    expect(screen.queryByRole('tooltip')).toBeNull();
    const row = screen.getByText('Max retries').closest('.rx-srow') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /information/i }));
    expect(await screen.findByText('Retries after the first try. 0 means no retries.')).toBeTruthy();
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
    slide('Pause after failures', '5');
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.stopAfter': '5' }));
    expect(await screen.findByText('Saved the Auto-run setting.')).toBeTruthy();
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

describe('the check before Auto-run turns on', () => {
  /**
   * @req FR:reactor/sweep-driver/preflight.page
   * @req FR:reactor/sweep-driver/preflight.page.where
   * @req FR:reactor/sweep-driver/gauge.popover.setup
   */
  it('keeps Auto-run off while a check fails, lists each check with its fix in the popover, and starts it after Recheck passes', async () => {
    const user = userEvent.setup();
    const d = await page(drive(view({ enabled: false, state: 'off' })));
    d.s.pf = SIGNED_OUT;
    await user.click(await ring());
    const setup = within(await screen.findByRole('dialog', { name: 'Auto-run' })).getByRole('group', { name: 'Set up auto-run' });
    expect(await within(setup).findByText('You are not signed in to Claude Code.')).toBeTruthy();
    expect(within(setup).getByText('Claude Code is installed')).toBeTruthy();
    expect(within(setup).getByText('In a terminal, run `claude auth login`. Then select Recheck.')).toBeTruthy();
    expect(within(setup).getByText('Optional')).toBeTruthy();
    expect(within(setup).getByRole('button', { name: 'Start auto-run' })).toBeDisabled();
    expect(d.host.policy).not.toHaveBeenCalledWith({ 'queue.agent.auto': 'true' });
    d.s.pf = PASS;
    await user.click(within(setup).getByRole('button', { name: 'Recheck' }));
    await waitFor(() => expect(within(setup).getByRole('button', { name: 'Start auto-run' })).toBeEnabled());
    await user.click(within(setup).getByRole('button', { name: 'Start auto-run' }));
    await waitFor(() => expect(d.host.policy).toHaveBeenCalledWith({ 'queue.agent.auto': 'true' }));
  });


  /**
   * @req FR:reactor/sweep-driver/settings.card.on
   * @req FR:reactor/sweep-driver/preflight.page.where
   */
  it('keeps Auto-run off in Settings while a check fails, says the first failed check and its fix in one line, and turns it on when Try again passes', async () => {
    const user = userEvent.setup();
    const puts: Record<string, string>[] = [];
    const startManager = vi.fn(async () => ({ status: 'running' as const, folder: '/work/manager', defaultFolder: '/work/manager', maxWorkers: 3 }));
    const h = {
      queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [], repos: [] }) as never),
      subscribe: vi.fn(() => () => undefined), act: vi.fn(async () => undefined), open: vi.fn(),
      policy: vi.fn(async (next?: Record<string, string>) => { if (next) puts.push(next); return { file: '/x', values: {}, repos: [] } as PolicyView; }),
      preflight: vi.fn(async () => SIGNED_OUT),
      manager: vi.fn(async () => ({ status: 'not-found' as const, folder: '/work/manager', defaultFolder: '/work/manager', maxWorkers: 3 })),
      startManager,
      confirm: vi.fn(async () => true),
    };
    render(<SettingsView host={h as never} onDone={() => undefined} />);
    await screen.findByRole('heading', { level: 3, name: 'Sweep' });
    await user.click(await screen.findByRole('button', { name: 'Turn on' }));
    expect(await screen.findByText("Can't turn on: You are not signed in to Claude Code. In a terminal, run `claude auth login`.")).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Set up auto-run' })).toBeNull();
    expect(puts).not.toContainEqual({ 'queue.agent.auto': 'true' });
    // The runner never reads as set up while the check fails.
    expect(screen.queryByText(/^Verified/)).toBeNull();
    h.preflight.mockResolvedValue(PASS);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(puts).toContainEqual({ 'queue.agent.auto': 'true' }));
    expect(startManager).not.toHaveBeenCalled();
  });
});

describe('monitoring: order, gave up, clear failed, and retries', () => {
  const at = (min: number) => new Date(NOW - min * 60_000).toISOString();
  /** @req FR:reactor/sweep-driver/monitor.table.order */
  it('lists the finished runs newest first in History', async () => {
    history.replaceState(null, '', '#/monitoring');
    await page(drive(view(), [run('old111', { startedAt: at(30), status: 'done', key: 'acme/app#1' }), run('new222', { startedAt: at(1), status: 'done', key: 'acme/app#3' }), run('mid333', { startedAt: at(10), status: 'done', key: 'acme/app#2' })]));
    const hist = await screen.findByRole('list', { name: 'History' });
    expect(within(hist).getAllByRole('listitem').map((i) => /app#\d/.exec(i.textContent ?? '')?.[0])).toEqual(['app#3', 'app#2', 'app#1']);
  });

  /** @req FR:reactor/sweep-driver/monitor.table.gaveup */
  it('shows a run that ran out of retries as Gave up after N tries, not as a plain failure', async () => {
    history.replaceState(null, '', '#/monitoring');
    await page(drive(view(), [run('g1', { status: 'gaveup', attempt: 3, error: 'Not logged in' }), run('f1', { status: 'failed', attempt: 1, startedAt: at(20) })]));
    const cell = await screen.findByText('Gave up after 3 tries');
    expect(cell.closest('li')?.getAttribute('data-status')).toBe('gaveup');
    expect(screen.getByText('Failed')).toBeTruthy();
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.flyout
   * @req FR:reactor/sweep-driver/monitor.table.row
   * @req FR:reactor/sweep-driver/monitor.table.detail
   */
  it('shows a run as a plain row with an icon, words, the duration, and a muted id, and opens its details with Copy and the PR link', async () => {
    history.replaceState(null, '', '#/monitoring');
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
    const fly = await screen.findByRole('dialog', { name: 'Review on acme/app#7' });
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
    history.replaceState(null, '', '#/monitoring');
    const user = userEvent.setup();
    await page(drive(view(), [run('f2abcdef', { status: 'failed', key: 'acme/app#8', startedAt: at(5), endedAt: at(3), error: 'Timed out' })]));
    const hist = await screen.findByRole('list', { name: 'History' });
    await user.click(within(hist).getByRole('button', { name: /Review on app#8/ }));
    const fly = await screen.findByRole('dialog', { name: 'Review on acme/app#8' });
    expect(fly.textContent).toContain('Timed out');
    expect(within(fly).queryByText('Exit code')).toBeNull();
  });

  /** @req FR:reactor/sweep-driver/monitor.clear */
  it('clears the failed runs, says how many, and leaves the rest', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring');
    const d = await page(drive(view(), [run('a1', { status: 'failed' }), run('a2', { status: 'gaveup', attempt: 3 }), run('a3', { status: 'done', key: 'acme/app#2' })]));
    const btn = await screen.findByRole('button', { name: 'Clear failed runs' });
    await user.click(btn);
    expect(d.host.clearFailedRuns).toHaveBeenCalled();
    expect(await screen.findByText('Cleared 2 failed runs')).toBeTruthy();
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'History' })).getAllByRole('listitem')).toHaveLength(1));
    expect(screen.getByRole('button', { name: 'Clear failed runs' })).toBeDisabled();
  });

  /** @req FR:reactor/sweep-driver/settings.card */
  it('sets max retries in the card, from 0 to 5, and refuses the rest', async () => {
    const user = userEvent.setup();
    const puts: Record<string, string>[] = [];
    const h = { queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [], repos: [] }) as never), subscribe: vi.fn(() => () => undefined), act: vi.fn(async () => undefined), open: vi.fn(), policy: vi.fn(async (next?: Record<string, string>) => { if (next) puts.push(next); return { file: '/x', values: {}, repos: [] } as PolicyView; }) };
    render(<SettingsView host={h as never} onDone={() => undefined} />);
    await screen.findByRole('heading', { level: 3, name: 'Sweep' });
    await user.click(await screen.findByRole('button', { name: 'Show limits' }));
    const f = screen.getByRole('slider', { name: 'Max retries' });
    expect(f).toHaveValue('2');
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
  /** @req FR:reactor/sweep-driver/breaker.reason */
  it('shows the reason in the ring tip and the popover, and Resume asks the host', async () => {
    const user = userEvent.setup();
    const d = await page(drive(stopped()));
    const b = await ring();
    expect(b.getAttribute('aria-label')).toBe('Paused: 3 runs failed. Fix the cause, then resume.');
    await user.click(b);
    const pop = await screen.findByRole('dialog', { name: 'Auto-run' });
    expect(within(pop).getByText('Paused: 3 runs failed. Fix the cause, then resume.')).toBeTruthy();
    await user.click(within(pop).getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(d.host.pauseDriver).toHaveBeenCalledWith(false));
  });
  /** @req FR:reactor/sweep-driver/breaker.reason */
  it('shows the reason on Monitoring with a Resume button, and the host refusal when the fix is not done', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring');
    const d = await page(drive(stopped()));
    const mon = await screen.findByRole('main', { name: 'Monitoring' });
    expect(await within(within(mon).getByRole('region', { name: 'Why auto-run does not run' })).findByText('Paused: 3 runs failed. Fix the cause, then resume.')).toBeTruthy();
    d.host.pauseDriver.mockRejectedValueOnce(new Error('Cannot resume yet: Claude Code is not signed in.'));
    await user.click(within(mon).getByRole('button', { name: 'Resume' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Cannot resume yet');
  });
});

describe('the stop card', () => {
  const TRIP = { failures: 3, error: 'The agent reported an error: boom', at: new Date(NOW - 120_000).toISOString() };
  const stopped = () => view({ state: 'paused', reason: '3 runs failed. Fix the cause, then resume.', trip: TRIP });
  /** @req FR:reactor/sweep-driver/breaker.page */
  it('shows the count, the last error, and the time with one Resume in the popover', async () => {
    const user = userEvent.setup();
    const d = await page(drive(stopped()));
    await user.click(await ring());
    const pop = await screen.findByRole('dialog', { name: 'Auto-run' });
    expect(within(pop).getByText('Paused: 3 runs failed. Fix the cause, then resume.')).toBeTruthy();
    expect(within(pop).getByText('3 failed runs in a row')).toBeTruthy();
    expect(within(pop).getByText(/Last error: The agent reported an error: boom/)).toBeTruthy();
    expect(within(pop).getAllByRole('button', { name: 'Resume' })).toHaveLength(1);
    await waitFor(() => expect((within(pop).getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(false));
    await user.click(within(pop).getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(d.host.pauseDriver).toHaveBeenCalledWith(false));
  });
  /** @req FR:reactor/sweep-driver/breaker.page */
  it('shows the same card on Monitoring', async () => {
    history.replaceState(null, '', '#/monitoring');
    await page(drive(stopped()));
    const mon = await screen.findByRole('main', { name: 'Monitoring' });
    expect(await within(mon).findByText('3 failed runs in a row')).toBeTruthy();
    expect(within(mon).getByText(/Last error: The agent reported an error: boom/)).toBeTruthy();
    expect(within(mon).getByRole('button', { name: 'Resume' })).toBeTruthy();
  });
  /** @req FR:reactor/sweep-driver/breaker.page.blocked */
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
    await user.click(within(mon).getByRole('button', { name: 'Recheck' }));
    await waitFor(() => expect((within(mon).getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(false));
    expect(within(mon).queryByText(/Cannot resume yet/)).toBeNull();
  });
  /** @req FR:reactor/sweep-driver/breaker.page */
  it('shows no stop card while running', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring');
    const d = await page(drive(view()));
    const mon = await screen.findByRole('main', { name: 'Monitoring' });
    expect(within(mon).queryByText(/failed runs? in a row/)).toBeNull();
    expect(within(mon).queryByRole('button', { name: 'Recheck' })).toBeNull();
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
    expect(screen.queryByRole('dialog', { name: 'Auto-run' })).toBeNull();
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
  /** @req FR:reactor/sweep-driver/audit.disabled */
  it('greys Start of the sweep manager while Claude Code is signed out, and says what unblocks it', async () => {
    const h = settingsHost(SIGNED_OUT);
    render(<SettingsView host={h as never} onDone={() => undefined} />);
    // The manager sits behind Details.
    await userEvent.click(await screen.findByRole('button', { name: 'Show details' }));
    const start = await screen.findByRole('button', { name: 'Start' });
    await waitFor(() => expect(start).toBeDisabled());
    expect(start).toHaveAttribute('title', 'Cannot start: You are not signed in to Claude Code.');
    expect(screen.getByText('Cannot start: You are not signed in to Claude Code.')).toBeTruthy();
  });
  /** @req FR:reactor/sweep-driver/audit.disabled */
  it('keeps Start on when the checks pass', async () => {
    const h = settingsHost(PASS);
    render(<SettingsView host={h as never} onDone={() => undefined} />);
    // The manager sits behind Details.
    await userEvent.click(await screen.findByRole('button', { name: 'Show details' }));
    const start = await screen.findByRole('button', { name: 'Start' });
    await waitFor(() => expect(h.preflight).toHaveBeenCalled());
    expect(start).toBeEnabled();
  });
  /** @req FR:reactor/sweep-driver/audit.disabled */
  it('greys Clear failed when no run failed', async () => {
    history.replaceState(null, '', '#/monitoring');
    await page(drive(view(), [run('ok1', { status: 'done' })]));
    expect(await screen.findByRole('button', { name: 'Clear failed runs' })).toBeDisabled();
  });
});


describe('why auto-run does not run', () => {
  const pop = async (user: ReturnType<typeof userEvent.setup>) => { await user.click(await ring()); return screen.findByRole('dialog', { name: 'Auto-run' }); };
  const mon = async () => { history.replaceState(null, '', '#/monitoring'); return screen.findByRole('main', { name: 'Monitoring' }); };
  const card = (root: HTMLElement) => within(root).getByRole('region', { name: 'Why auto-run does not run' });
  /**
   * @req FR:reactor/sweep-driver/why.card
   * @req FR:reactor/sweep-driver/why.card.paused
   * @req FR:reactor/sweep-driver/why.card.one
   * @req FR:reactor/sweep-driver/why.tip
   */
  it('offers one clear Resume for a pause by the owner, in the tip, the popover, and Monitoring', async () => {
    const user = userEvent.setup();
    const d = await page(drive(view({ state: 'paused', pausedBy: 'owner' })));
    expect((await ring()).getAttribute('aria-label')).toBe('Paused by you. Open to resume.');
    const p = await pop(user);
    expect(within(card(p)).getByText('Paused by you. No new run starts until you resume.')).toBeTruthy();
    expect(within(p).getAllByRole('button', { name: 'Resume' })).toHaveLength(1);
    expect(within(p).queryByRole('button', { name: 'Pause all' })).toBeNull();
    await waitFor(() => expect((within(card(p)).getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(false));
    await user.click(within(card(p)).getByRole('button', { name: 'Resume' }));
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
    expect(within(card(m)).getByText('Auto-run is paused. No new run starts until you resume.')).toBeTruthy();
    expect(await within(m).findByText('Cannot resume yet: Claude Code is not signed in.')).toBeTruthy();
    expect((within(card(m)).getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(true);
    d.s.pf = PASS;
    await user.click(within(m).getByRole('button', { name: 'Recheck' }));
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
    expect((await ring()).getAttribute('aria-label')).toBe('Waiting for capacity: CPU 92% over 85%. Runs start again by themselves.');
    const p = await pop(user);
    const c = card(p);
    expect(within(c).getByText('Waiting for capacity: CPU 92% over 85%. Runs start again by themselves.')).toBeTruthy();
    expect(within(p).queryByRole('button', { name: 'Resume' })).toBeNull();
    const calls = d.host.driver.mock.calls.length;
    await user.click(within(c).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(d.host.driver.mock.calls.length).toBeGreaterThan(calls));
    await user.click(within(c).getByRole('button', { name: 'Change limits' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Settings' })).toBeInTheDocument();
  });
  // @req FR:reactor/sweep-driver/why.card.held
  it('says why a hold by another Reactor waits, on Monitoring, with Check again and no Change limits', async () => {
    history.replaceState(null, '', '#/monitoring');
    await page(drive(view({ state: 'waiting', hold: 'lock', reason: 'Another Reactor (process 42) runs the sweep. Quit it to run the sweep here.' })));
    const c = card(await mon());
    expect(within(c).getByText('Waiting for capacity: Another Reactor (process 42) runs the sweep. Quit it to run the sweep here. Runs start again by themselves.')).toBeTruthy();
    expect(within(c).getByRole('button', { name: 'Check again' })).toBeTruthy();
    expect(within(c).queryByRole('button', { name: 'Change limits' })).toBeNull();
    expect(within(c).queryByRole('button', { name: 'Resume' })).toBeNull();
  });
  /**
   * @req FR:reactor/sweep-driver/why.card.off
   * @req FR:reactor/sweep-driver/why.tip
   */
  it('offers Set up auto-run on Monitoring while off', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring');
    const d = await page(drive(view({ enabled: false, state: 'off' })));
    expect((await ring()).getAttribute('aria-label')).toBe('Auto-run is not set up. Open to set it up.');
    const c = card(await mon());
    expect(within(c).getByText('Auto-run is not set up. AI actions run once you set it up.')).toBeTruthy();
    await user.click(within(c).getByRole('button', { name: 'Set up auto-run' }));
    await waitFor(() => expect(d.host.policy).toHaveBeenCalledWith({ 'queue.agent.auto': 'true' }));
  });
  /**
   * @req FR:reactor/sweep-driver/why.card.off
   * @req FR:reactor/sweep-driver/gauge.popover.setup
   */
  it('shows the setup panel in the popover while off, with no stop card and no switch', async () => {
    const user = userEvent.setup();
    await page(drive(view({ enabled: false, state: 'off' })));
    const p = await pop(user);
    expect(within(p).queryByRole('region', { name: 'Why auto-run does not run' })).toBeNull();
    expect(within(p).queryByRole('switch')).toBeNull();
    expect(within(p).getByRole('group', { name: 'Set up auto-run' })).toBeTruthy();
  });
  /**
   * @req FR:reactor/sweep-driver/why.card
   * @req FR:reactor/sweep-driver/settings.card.status
   */
  it('shows Paused with the same reason and a primary Resume in the status row of Settings, and Pause while it runs', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/settings');
    const d = await page(drive(view({ state: 'paused', pausedBy: 'owner' })));
    const sweep = await screen.findByRole('region', { name: 'Sweep' });
    expect(await within(sweep).findByText('Paused', { selector: '[role=status] *, [role=status]' })).toBeTruthy();
    expect(within(sweep).getByText('Paused by you. No new run starts until you resume.')).toBeTruthy();
    expect(within(sweep).queryByRole('region', { name: 'Why auto-run does not run' })).toBeNull();
    const resume = within(sweep).getByRole('button', { name: 'Resume' });
    await waitFor(() => expect(resume).toBeEnabled());
    await user.click(resume);
    await waitFor(() => expect(d.host.pauseDriver).toHaveBeenCalledWith(false));
    d.s.view = view();
    act(() => d.s.listeners.forEach((f) => f()));
    await user.click(await within(sweep).findByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(d.host.pauseDriver).toHaveBeenCalledWith(true));
  });
  /** @req FR:reactor/sweep-driver/settings.card.live */
  it('shows a hold by load as Held in Settings, in the words of Monitoring, with no resource reason', async () => {
    history.replaceState(null, '', '#/settings');
    await page(drive(view({ state: 'waiting', hold: 'load', reason: 'Memory 92% over 85%' })));
    const sweep = await screen.findByRole('region', { name: 'Sweep' });
    expect(await within(sweep).findByText('Waiting for capacity', { selector: '[role=status] *, [role=status]' })).toBeTruthy();
    expect(within(sweep).getByRole('button', { name: 'Pause' })).toBeTruthy();
    expect(within(sweep).queryByText(/Memory 92%/)).toBeNull();
    expect(within(sweep).queryByRole('region', { name: 'Why auto-run does not run' })).toBeNull();
  });
});

describe("what's using it", () => {
  const pop = async (user: ReturnType<typeof userEvent.setup>) => { await user.click(await ring()); return screen.findByRole('dialog', { name: 'Auto-run' }); };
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
  const block = (root: HTMLElement) => within(root).queryByRole('region', { name: /^Top (memory|CPU) users$/ });

  /**
   * @req FR:reactor/sweep-driver/gauge.popover.usage
   * @req FR:reactor/sweep-driver/gauge.tip.cause
   * @req FR:reactor/sweep-driver/usage.readonly
   */
  it('names the cause in one line in the popover, with no list', async () => {
    const user = userEvent.setup();
    await page(drive(near()));
    expect((await ring()).getAttribute('aria-label')).toBe('Memory 70%: Google Chrome 3.1 GB, Claude 2.4 GB, Dev servers (vite) 300 MB. Running');
    const p = await pop(user);
    expect(within(p).getByText('Memory 70%: Google Chrome, Claude, Dev servers (vite)')).toBeTruthy();
    expect(within(p).queryByText("What's using it")).toBeNull();
    expect(p.querySelector('.rx-ulist')).toBeNull();
    cleanup();
    await page();
    expect((await pop(user)).querySelector('.rx-use-l')).toBeNull();
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.usage
   * @req FR:reactor/sweep-driver/monitor.usage.kind
   * @req FR:reactor/sweep-driver/monitor.order
   * @req FR:reactor/sweep-driver/monitor.flyout
   * @req FR:reactor/sweep-driver/usage.block
   * @req FR:reactor/sweep-driver/usage.block.count
   * @req FR:reactor/sweep-driver/usage.a11y
   * @req FR:reactor/sweep-driver/usage.readonly
   * @req FR:reactor/sweep-driver/governor.top.@http
   */
  it('shows the meters with no card, and a link that opens the machine flyout with the top users, every session and server, and keeps the kind', async () => {
    history.replaceState(null, '', '#/monitoring');
    const user = userEvent.setup();
    const d = withUsage(drive());
    await page(d);
    const m = await mon();
    const cap = within(m).getByRole('region', { name: 'Capacity' });
    expect(within(cap).getAllByRole('meter')).toHaveLength(4);
    // No card wraps the meters, and the top users moved to the flyout.
    expect(cap.querySelector('.rx-card')).toBeNull();
    expect(block(cap)).toBeNull();
    await user.click(within(cap).getByRole('button', { name: 'See what uses this machine' }));
    const fly = await screen.findByRole('dialog', { name: 'What uses this machine' });
    expect(d.host.driverUsage).toHaveBeenCalled();
    expect(within(fly).getByRole('button', { name: 'Memory' })).toHaveAttribute('aria-pressed', 'true');
    const b = within(fly).getByRole('region', { name: 'Top memory users' });
    const items = await within(b).findAllByRole('listitem');
    expect(within(b).getByRole('list').tagName).toBe('OL');
    expect(items.map((i) => i.textContent)).toEqual([
      'Google Chrome3.1 GB12 processes · 19% of machine',
      'Claude2.4 GB4 processes · 15% of machine · Partly by Reactor',
      'Dev servers (vite)300 MB1 process · 2% of machine · By Reactor',
    ]);
    for (const bar of b.querySelectorAll('.rx-ubar')) expect(bar.getAttribute('aria-hidden')).toBe('true');
    expect((b.querySelector('.rx-ubar-f') as HTMLElement).style.width).toBe('19.4%');
    // Every session and server on the machine, with its process id, Reactor or not.
    const ses = within(fly).getByRole('table', { name: 'Claude Code sessions' });
    expect(within(ses).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual(['101Claudeclaude …340 MB4%Reactor app#12', '102Claudeclaude …300 MB3%Reactor app#14', '400Claudeclaude …610 MB2%Outside']);
    expect(within(within(fly).getByRole('table', { name: 'Servers' })).getAllByRole('row')).toHaveLength(4);
    await user.click(within(fly).getByRole('button', { name: 'CPU' }));
    const c = within(fly).getByRole('region', { name: 'Top CPU users' });
    expect(within(c).getAllByRole('listitem').map((i) => i.textContent)).toEqual(['Google Chrome20%12 processes · 20% of machine']);
    expect(within(fly).queryAllByRole('button', { name: /stop|end|kill/i })).toHaveLength(0);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'What uses this machine' })).toBeNull());
    expect(screen.getByRole('main', { name: 'Monitoring' })).toBeTruthy();
    // The kind stays after a reload.
    cleanup();
    history.replaceState(null, '', '#/monitoring');
    await page(withUsage(drive()));
    await user.click(within(await mon()).getByRole('button', { name: 'See what uses this machine' }));
    expect(within(await screen.findByRole('dialog', { name: 'What uses this machine' })).getByRole('button', { name: 'CPU' })).toHaveAttribute('aria-pressed', 'true');
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.usage.open
   * @req FR:reactor/sweep-driver/usage.block
   */
  it('names every pressing metric under the meters, and in the flyout', async () => {
    history.replaceState(null, '', '#/monitoring');
    const user = userEvent.setup();
    const sessions: Cause = { kind: 'sessions', used: 3, limit: 3, level: 'over', text: 'Sessions 3 of 3: 2 by Reactor, 1 other.', usage: USAGE };
    const mem: Cause = { kind: 'mem', used: 70, limit: 85, level: 'near', text: 'Memory 70%: Google Chrome 3.1 GB.', usage: USAGE };
    await page(withUsage(drive(view({ cause: sessions, causes: [sessions, mem] }))));
    const cap = within(await mon()).getByRole('region', { name: 'Capacity' });
    expect(within(cap).getByText('Sessions 3 of 3 · At limit')).toBeTruthy();
    expect(within(cap).getByText('Memory 70% · limit 85% · Near')).toBeTruthy();
    await user.click(within(cap).getByRole('button', { name: 'See what uses this machine' }));
    const b = within(await screen.findByRole('dialog', { name: 'What uses this machine' })).getByRole('region', { name: 'Top memory users' });
    expect(await within(b).findAllByRole('listitem')).toHaveLength(3);
  });

  /**
   * @req FR:reactor/sweep-driver/usage.block.fail
   * @req FR:reactor/sweep-driver/usage.block.windows
   */
  it('says when the list cannot be read, and that Windows shows memory only', async () => {
    history.replaceState(null, '', '#/monitoring');
    const user = userEvent.setup();
    const machine = async () => { await user.click(within(await mon()).getByRole('button', { name: 'See what uses this machine' })); return screen.findByRole('dialog', { name: 'What uses this machine' }); };
    await page(withUsage(drive(), { ...USAGE, ok: false, mem: [], cpu: [] }));
    const f = await machine();
    expect((await within(f).findAllByText("Can't read the process list.")).length).toBeGreaterThan(0);
    expect(within(f).queryByRole('list')).toBeNull();
    cleanup();
    history.replaceState(null, '', '#/monitoring');
    await page(withUsage(drive(), { ...USAGE, memOnly: true, cpu: [] }));
    const w = await machine();
    await user.click(within(w).getByRole('button', { name: 'CPU' }));
    expect(await within(w).findByText('Windows shows memory only per process.')).toBeTruthy();
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.procs
   * @req FR:reactor/sweep-driver/monitor.procs.active
   * @req FR:reactor/sweep-driver/monitor.procs.once
   * @req FR:reactor/sweep-driver/governor.census.list
   * @req FR:reactor/sweep-driver/usage.block.count
   */
  // @req FR:reactor/sweep-driver/monitor.procs.folder
  it('shows Sessions and Servers with the split, the limit, and a row per session, a run once, Reactor first', async () => {
    history.replaceState(null, '', '#/monitoring');
    await page(withUsage(drive()));
    const m = await mon();
    const ses = await within(m).findByRole('region', { name: 'Sessions' });
    expect(await within(ses).findByText('3 sessions: 2 started by Reactor, 1 outside')).toBeTruthy();
    expect(within(ses).getByText('Reactor uses 2 of 3')).toBeTruthy();
    // The run of app#12 shows once, with its process figures; app#14 has a Reactor process and no run here.
    await waitFor(() => expect(within(ses).getAllByRole('row')).toHaveLength(4));
    const rows = within(ses).getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(within(ses).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Session', 'Folder', 'Kind', 'Started by', 'Age', 'CPU', 'Memory', 'Status', 'Stop']);
    expect(rows).toEqual(['app#12app-12reviewReactor3 min ago12%340 MBRunningStop', 'Claude–claude …Reactor app#14–3%300 MBRunning', 'Claudecatalystclaude …Outside–2%610 MBRunning']);
    const srv = within(m).getByRole('region', { name: 'Servers' });
    expect(within(srv).getByText('3 servers: 1 started by Reactor, 2 outside')).toBeTruthy();
    expect(within(srv).getByText('Reactor uses 1 of 2')).toBeTruthy();
    expect(within(srv).getAllByRole('row')).toHaveLength(4);
    expect(srv.textContent).not.toMatch(/--|\/Users/);
    // The command cell takes the free width and keeps the full command on hover. @req FR:reactor/sweep-driver/monitor.procs.command
    const cmds = [...srv.querySelectorAll('td.rx-cmd')];
    expect(cmds).toHaveLength(3);
    expect(cmds[0]!.querySelector('code')).toHaveAttribute('title', 'node vite …');
    expect(ses.querySelectorAll('td.rx-cmd')).toHaveLength(3);
    // The order of the page: Capacity, Queued, Sessions, Servers, History.
    const heads = within(m).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(heads.filter((h) => ['Capacity', 'Queued', 'Sessions', 'Servers', 'History'].includes(h ?? ''))).toEqual(['Capacity', 'Queued', 'Sessions', 'Servers', 'History']);
  });

  /** @req FR:reactor/sweep-driver/monitor.procs.empty */
  it('says what Sessions looks for when it finds none', async () => {
    history.replaceState(null, '', '#/monitoring');
    await page(withUsage(drive(view(), []), { ...USAGE, sessions: { reactor: 0, other: 0 }, sessionList: [] }));
    const ses = await within(await mon()).findByRole('region', { name: 'Sessions' });
    expect(await within(ses).findByText('No Claude Code sessions found. Reactor looks for every Claude Code process on this machine, started by Reactor or not.')).toBeTruthy();
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.queued
   * @req FR:reactor/sweep-driver/monitor.queued.act
   * @req FR:reactor/sweep-driver/ai.queued
   */
  it('lists the queued AI requests and comments with the PR, kind, and age, and no Cancel on each row', async () => {
    history.replaceState(null, '', '#/monitoring');
    const d = withUsage(drive());
    const saved = { actions: [{ key: 'acme/app#1', kind: 'review', at: new Date(NOW - 60_000).toISOString() }, { key: 'acme/app#4', kind: 'snooze', at: new Date(NOW).toISOString(), until: 'x' }], comments: [{ key: 'acme/app#5', text: 'fix the test', at: new Date(NOW - 120_000).toISOString() }] };
    const host = { ...d.host, actions: vi.fn(async () => structuredClone(saved)), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) };
    await page({ ...d, host });
    const q = await within(await mon()).findByRole('region', { name: 'Queued' });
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
    history.replaceState(null, '', '#/monitoring');
    const user = userEvent.setup();
    const d = withUsage(drive());
    const saved = { actions: [{ key: 'acme/app#1', kind: 'review', at: new Date(NOW - 60_000).toISOString() }], comments: [{ key: 'acme/app#5', text: 'fix the flaky test\nthen rerun', at: new Date(NOW - 120_000).toISOString() }] };
    const host = { ...d.host, actions: vi.fn(async () => structuredClone(saved)), setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) };
    const calls = () => host.actions.mock.calls.length;
    await page({ ...d, host });
    const q = await within(await mon()).findByRole('region', { name: 'Queued' });
    await waitFor(() => expect(within(q).getAllByRole('row')).toHaveLength(3));
    // No hover card and no underlined number: the row is the one target.
    await user.hover(within(q).getByText('#1'));
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(within(q).getByText('#1').getAttribute('tabindex')).toBeNull();
    // A click on the kind cell opens the review; the summary reads the board row only.
    const before = calls();
    await user.click(within(q).getByText('Review'));
    const fly = await screen.findByRole('dialog', { name: 'Review on acme/app#1' });
    expect(calls()).toBe(before);
    expect(fly.textContent).toContain('Title 1');
    expect(fly.textContent).toContain('Needs review');
    expect(fly.textContent).toContain('/catalyst:pr-review 1');
    expect(within(fly).getByRole('region', { name: 'Still needed?' }).textContent).toContain('PR #1 is still in');
    expect(within(fly).queryByRole('button', { name: /Run now/ })).toBeNull();
    await user.click(within(fly).getByRole('button', { name: 'Keep' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Review on acme/app#1' })).toBeNull());
    expect(host.setAction).not.toHaveBeenCalled();
    // Enter on a row opens it too. A comment shows its full text, and the PR left the board.
    within(q).getByRole('button', { name: 'Details of comment on acme/app#5' }).focus();
    await user.keyboard('{Enter}');
    const c = await screen.findByRole('dialog', { name: 'Comment on acme/app#5' });
    expect(c.textContent).toContain('fix the flaky test');
    expect(c.textContent).toContain('then rerun');
    expect(within(c).getByRole('region', { name: 'Still needed?' }).textContent).toContain('probably not needed');
    await user.click(within(c).getByRole('button', { name: 'Cancel request' }));
    expect(host.setComment).toHaveBeenCalledWith('acme/app#5', null);
  });

  /**
   * @req FR:reactor/sweep-driver/settings.card
   * @req FR:reactor/sweep-driver/settings.card.range
   * @req FR:reactor/sweep-driver/governor.near
   */
  it('sets the near mark in the Sweep card, from 50 to 99, with the host default', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/settings');
    const d = await page(drive(view({ capacity: { ...view().capacity, near: 75 } })));
    const sweep = await screen.findByRole('region', { name: 'Sweep' });
    await user.click(within(sweep).getByRole('button', { name: 'Show limits' }));
    const sl = await within(sweep).findByRole('slider', { name: 'Near mark' });
    expect(sl).toHaveValue('75');
    expect(sl).toHaveAttribute('min', '50');
    expect(sl).toHaveAttribute('max', '99');
    fireEvent.change(sl, { target: { value: '90' } }); fireEvent.keyUp(sl);
    await waitFor(() => expect(d.s.policy).toMatchObject({ 'queue.driver.nearPercent': '90' }));
    const row = sl.closest('.rx-srow') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /information/i }));
    expect(await screen.findByText("Show what's using resources once usage reaches this share of a limit.")).toBeTruthy();
  });
});

describe('AI actions offered only when they run', () => {
  const AI = /Review|Sweep|Assist|Autopilot|Comment/;
  const open = async (v: DriverView | null, extra: Record<string, unknown> = {}) => {
    const user = userEvent.setup();
    const d = drive(v ?? view());
    const host = { ...d.host, setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined), ...extra };
    const r = rig([mk(1, 'review')], {}, {}, host as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    if (v) await waitFor(() => expect(host.driver).toHaveBeenCalled());
    await act(async () => { await new Promise((f) => setTimeout(f, 0)); });
    await user.click((await screen.findAllByRole('button', { name: /^Action/ }))[0]!);
    return { user, host, items: await screen.findAllByRole('menuitem') };
  };
  const names = (items: HTMLElement[]) => items.map((i) => i.textContent ?? '');

  /**
   * One row per state: the AI items show only when Auto-run runs them now or on Resume.
   * @req FR:reactor/sweep-driver/ai.menu
   * @req FR:reactor/sweep-driver/ai.menu.off
   * @req FR:reactor/sweep-driver/ai.menu.other
   */
  it.each([
    ['running', view({ aiActions: { ready: true } }), true, ''],
    ['paused by the owner', view({ state: 'paused', pausedBy: 'owner', aiActions: { ready: true } }), true, ''],
    ['held by load', view({ state: 'waiting', hold: 'load', aiActions: { ready: true } }), true, ''],
    ['not set up', view({ enabled: false, state: 'off', aiActions: { ready: false, reason: 'Auto-run is not set up', fix: 'setup' } }), false, 'Set up auto-run'],
    ['held by a failed check', view({ state: 'waiting', hold: 'check', aiActions: { ready: false, reason: 'Sign in to Claude Code', fix: 'setup' } }), false, 'Set up auto-run'],
    ['paused by the driver', view({ state: 'paused', pausedBy: 'driver', reason: '3 runs failed.', aiActions: { ready: false, reason: 'Auto-run paused after failed runs', fix: 'monitoring' } }), false, 'Open monitoring'],
  ] as const)('%s', async (_name, v, ready, fix) => {
    const { items } = await open(v);
    const text = names(items);
    for (const k of ['Done', 'Snooze', 'Approve', 'Refresh', 'Live test', 'Release: Blocker']) expect(text.some((x) => x.includes(k))).toBe(true);
    if (ready) {
      for (const k of ['Review', 'Sweep', 'Assist', 'Autopilot', 'Comment']) expect(text.some((x) => x.includes(k))).toBe(true);
      expect(screen.queryByText(/AI actions are off/)).toBeNull();
      return;
    }
    expect(text.some((x) => AI.test(x.replace(/AI actions are off.*$/, '')) && !/AI actions are off/.test(x))).toBe(false);
    const info = screen.getByRole('menuitem', { name: new RegExp(`AI actions are off: ${v.aiActions!.reason}`) });
    expect(info).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('menuitem', { name: new RegExp(fix) })).not.toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByText(/queue until/)).toBeNull();
  });

  /** @req FR:reactor/sweep-driver/ai.menu.icons */
  it('shows an icon on every item, the info item too', async () => {
    for (const v of [view({ aiActions: { ready: true } }), view({ enabled: false, state: 'off', aiActions: { ready: false, reason: 'Auto-run is not set up', fix: 'setup' } })]) {
      const { items } = await open(v);
      for (const i of items) expect(i.querySelector('.rx-emo')?.textContent?.trim()).toBeTruthy();
      cleanup();
    }
  });

  /**
   * @req FR:reactor/sweep-driver/ai.menu.off
   * @req FR:reactor/sweep-driver/preflight.page.sheet
   */
  it('opens the setup dialog from Set up auto-run, and Monitoring from Open monitoring', async () => {
    const a = await open(view({ enabled: false, state: 'off', aiActions: { ready: false, reason: 'Sign in to Claude Code', fix: 'setup' } }));
    await a.user.click(screen.getByRole('menuitem', { name: /Set up auto-run/ }));
    await waitFor(() => expect(a.host.preflight).toHaveBeenCalled());
    expect(await screen.findByRole('dialog')).toBeTruthy();
    cleanup();
    const b = await open(view({ state: 'paused', pausedBy: 'driver', reason: 'x', aiActions: { ready: false, reason: 'Auto-run paused after failed runs', fix: 'monitoring' } }));
    await b.user.click(screen.getByRole('menuitem', { name: /Open monitoring/ }));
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
    expect(await byKey(view({ enabled: false, state: 'off', aiActions: { ready: false, reason: 'Auto-run is not set up', fix: 'setup' } }))).toBeNull();
    const r = rig([mk(1, 'review')], {}, {}, { setAction: vi.fn(async () => undefined), setComment: vi.fn(async () => undefined) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click((await screen.findAllByRole('button', { name: /^Action/ }))[0]!);
    const text = names(await screen.findAllByRole('menuitem'));
    for (const k of ['Review', 'Sweep', 'Assist', 'Autopilot', 'Comment']) expect(text.some((x) => x.includes(k))).toBe(true);
  });
});
