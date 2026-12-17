import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueuePage, SettingsView, type DriverView, type PolicyView, type Run } from '../src';
import { mk, NOW, rig } from './rig';

const view = (over: Partial<DriverView> = {}): DriverView => ({ enabled: true, state: 'running', capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 2, limit: 3 }, { kind: 'servers', used: 1, limit: 2 }, { kind: 'cpu', used: 41, limit: 80 }, { kind: 'mem', used: 58, limit: 85 }] }, ...over });
const run = (id: string, over: Partial<Run> = {}): Run => ({ id, key: 'acme/app#12', kind: 'review', backend: 'sdk', startedAt: new Date(NOW - 180_000).toISOString(), status: 'running', cpu: 12, memMB: 340, servers: 0, attempt: 1, ...over });

/** A host over a driver the test steers. */
function drive(start: DriverView = view(), runs: Run[] = [run('abcdef123')]) {
  const s = { view: start, runs, listeners: [] as (() => void)[], policy: {} as Record<string, string> };
  const host = {
    driver: vi.fn(async () => structuredClone(s.view)),
    pauseDriver: vi.fn(async (p: boolean) => { s.view = { ...s.view, state: p ? 'paused' : 'running' }; return structuredClone(s.view); }),
    runs: vi.fn(async () => structuredClone(s.runs)),
    stopRun: vi.fn(async (id: string) => { s.runs = s.runs.map((r) => (r.id === id ? { ...r, status: 'cancelled' as const } : r)); }),
    onRuns: vi.fn((fn: () => void) => { s.listeners.push(fn); return () => undefined; }),
    policy: vi.fn(async (next?: Record<string, string>) => { if (next) { s.policy = { ...s.policy, ...next }; if ('queue.agent.auto' in next) s.view = { ...s.view, enabled: next['queue.agent.auto'] === 'true' }; } return { file: '/x', values: s.policy, repos: [] } as PolicyView; }),
  };
  return { s, host };
}
const page = async (d = drive()) => {
  const r = rig([mk(1, 'review')], {}, {}, d.host as never);
  render(<QueuePage host={r.h} now={() => NOW} />);
  await screen.findByRole('heading', { level: 1 });
  return { ...d, r };
};
const ring = () => screen.findByRole('button', { name: /Running|Automation off|Paused/ });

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
    expect(b.getAttribute('aria-label')).toBe('Automation off');
    expect(b.querySelector('.rx-ring-t')?.getAttribute('stroke-dasharray')).toBeTruthy();
    expect(b.querySelector('.rx-ring-p')).toBeNull();
    off.s.view = view({ state: 'held', reason: 'CPU 92% over 85%' });
    fireEvent.click(await screen.findByRole('button', { name: /Automation off/ }));
    act(() => off.s.listeners.forEach((f) => f()));
    const held = await screen.findByRole('button', { name: 'Paused: CPU 92% over 85%' });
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
   * @req FR:reactor/sweep-driver/gauge.popover.list
   * @req FR:reactor/sweep-driver/gauge.popover.keys
   */
  it('opens a dialog with the switch focused, the meters, and each active run; Escape closes and returns focus to the ring', async () => {
    const user = userEvent.setup();
    await page();
    const b = await ring();
    await user.click(b);
    const dlg = await screen.findByRole('dialog', { name: 'Automation' });
    expect(b.getAttribute('aria-expanded')).toBe('true');
    const sw = within(dlg).getByRole('switch', { name: 'Automation' });
    await waitFor(() => expect(sw).toHaveFocus());
    expect(within(dlg).getByRole('status').textContent).toBe('Running');
    expect(dlg.textContent).toContain('Sessions 2/3 · Servers 1/2');
    expect(dlg.textContent).toContain('CPU 41% · Mem 58%');
    const row = within(dlg).getByRole('listitem');
    for (const w of ['acme/app#12'.replace('acme/', ''), 'review', 'abcdef', '3 min ago', '12%', '340 MB', 'running']) expect(row.textContent).toContain(w);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(b).toHaveFocus();
  });

  /** @req FR:reactor/sweep-driver/gauge.popover.switch */
  it('turns the switch through the policy key', async () => {
    const user = userEvent.setup();
    const d = await page(drive(view({ enabled: false, state: 'off' })));
    await user.click(await ring());
    await user.click(within(await screen.findByRole('dialog')).getByRole('switch'));
    await waitFor(() => expect(d.host.policy).toHaveBeenCalledWith({ 'queue.agent.auto': 'true' }));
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
    await screen.findByRole('heading', { level: 1 });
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

  /** @req FR:reactor/sweep-driver/monitor.table */
  it('lists the runs in a table with Stop on each active run', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '#/monitoring');
    const d = await page(drive(view(), [run('abcdef123'), run('zzz999', { status: 'done', key: 'acme/app#9' })]));
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Item', 'Kind', 'Id', 'Age', 'CPU', 'Mem', 'Status', 'Stop']);
    expect(within(table).getAllByRole('columnheader').every((h) => h.getAttribute('scope') === 'col')).toBe(true);
    expect(within(table).getAllByRole('button', { name: /^Stop / })).toHaveLength(1);
    await user.click(within(table).getByRole('button', { name: 'Stop abcdef' }));
    expect(d.host.stopRun).toHaveBeenCalledWith('abcdef123');
  });

  /** @req FR:reactor/sweep-driver/monitor.log */
  it('logs each hold and resume with its time and reason', async () => {
    history.replaceState(null, '', '#/monitoring');
    const d = await page();
    expect(await screen.findByText('No pauses yet')).toBeTruthy();
    d.s.view = view({ state: 'held', reason: 'CPU 92% over 85%' });
    act(() => d.s.listeners.forEach((f) => f()));
    const log = await screen.findByRole('list', { name: 'Governor log' });
    expect(log.textContent).toContain('Paused: CPU 92% over 85%');
    d.s.view = view();
    act(() => d.s.listeners.forEach((f) => f()));
    await waitFor(() => expect(screen.getByRole('list', { name: 'Governor log' }).textContent).toContain('Resumed'));
  });
});

describe('the Automation card', () => {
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
  const open = async (r = settings()) => { render(<SettingsView host={r.h} onDone={() => undefined} />); await screen.findByRole('heading', { level: 3, name: 'Automation' }); return r; };

  /** @req FR:reactor/sweep-driver/settings.card */
  it('shows the switch and the four limits with their defaults', async () => {
    await open();
    expect(screen.getByRole('switch', { name: 'Run pending AI actions automatically' }).getAttribute('aria-checked') ?? (screen.getByRole('switch', { name: 'Run pending AI actions automatically' }) as HTMLInputElement).checked).toBeFalsy();
    expect(screen.getByText('Pauses new work when any limit is reached.')).toBeTruthy();
    expect((screen.getByRole('spinbutton', { name: 'Max sessions' }) as HTMLInputElement).value).toBe('3');
    expect((screen.getByRole('spinbutton', { name: 'Max servers' }) as HTMLInputElement).value).toBe('2');
    expect((screen.getByRole('spinbutton', { name: 'CPU limit (%)' }) as HTMLInputElement).value).toBe('80');
    expect((screen.getByRole('spinbutton', { name: 'Memory limit (%)' }) as HTMLInputElement).value).toBe('85');
  });

  /** @req FR:reactor/sweep-driver/settings.card.save */
  it('saves each change through the policy and tells the owner', async () => {
    const user = userEvent.setup();
    const r = await open();
    await user.click(screen.getByRole('switch', { name: 'Run pending AI actions automatically' }));
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.auto': 'true' }));
    const f = screen.getByRole('spinbutton', { name: 'Max sessions' });
    await user.clear(f); await user.type(f, '5'); await user.tab();
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.maxSessions': '5' }));
    const c = screen.getByRole('spinbutton', { name: 'CPU limit (%)' });
    await user.clear(c); await user.type(c, '90'); await user.tab();
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.cpu': '90/60' }));
    expect(await screen.findByText('Saved the Automation setting')).toBeTruthy();
  });

  /** @req FR:reactor/sweep-driver/settings.card.range */
  it('refuses a limit that is not a whole number in its range', async () => {
    const user = userEvent.setup();
    const r = await open();
    const f = screen.getByRole('spinbutton', { name: 'Max sessions' });
    for (const bad of ['0', '17', '2.5']) {
      await user.clear(f); await user.type(f, bad); await user.tab();
      expect((await screen.findByRole('alert')).textContent).toBe('Enter a whole number from 1 to 16.');
      expect(f.getAttribute('aria-invalid')).toBe('true');
    }
    const s = screen.getByRole('spinbutton', { name: 'Max servers' });
    await user.clear(s); await user.type(s, '0'); await user.tab();
    await waitFor(() => expect(r.puts).toContainEqual({ 'queue.agent.maxServers': '0' }));
    expect(r.puts.some((p) => 'queue.agent.maxSessions' in p)).toBe(false);
  });
});
