import { readFileSync } from 'node:fs';
import { S } from '../src/strings';
import { a11yFaults, railChat, nameOf } from './a11y';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueuePage, type DriverView, type Run } from '../src';
import type { Consumer, Usage } from '../src/capacity';
import type { Server, Session } from '../src/driver';
import { checksFacts, mergeCase, originOf, topRows } from '../src/monitor';
import type { PollView } from '@xerilium/catalyst-queue/schema';
import { mk, NOW, rig, ready } from './rig';

const at = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const SESSIONS: Session[] = [
  { id: 'pid:3001', name: 'Fix the login redirect', kind: 'desktop', kindLabel: 'Claude Desktop', folder: 'web', startedAt: at(3_600_000), cpu: 0.2, memMB: 280, status: 'idle', owner: 'outside', pid: 3001, stoppable: false },
  { id: 'run-1', name: 'Sweep on api#54', kind: 'reactor', kindLabel: 'Reactor run', folder: 'run-1', startedAt: at(180_000), cpu: 12.5, memMB: 410, status: 'active', owner: 'reactor', pid: 4101, stoppable: true, parentId: 'pid:3002' },
  { id: 'pid:3002', name: 'catalyst', kind: 'cli', kindLabel: 'CLI', folder: 'catalyst', startedAt: at(600_000), cpu: 4, memMB: 190, status: 'active', owner: 'outside', pid: 3002, stoppable: false },
];
const SERVERS: Server[] = [
  { pid: 3050, command: 'node next dev …', port: 3000, cwd: 'web', owner: 'outside', kind: 'other', project: 'web', cpu: 0.4, memMB: 300, startedAt: at(3_000_000) },
  { pid: 4120, command: 'node vite …', port: 5173, cwd: 'run-1', owner: 'reactor', kind: 'live', key: 'acme/api#54', repo: 'acme/api', number: 54, url: 'http://localhost:5173', stoppable: true, sessionId: 'run-1', cpu: 1.1, memMB: 120, startedAt: at(120_000) },
  { pid: 5000, command: 'python -m http.server …', owner: 'outside', cpu: 0, memMB: 20, startedAt: at(60_000) },
];
const view = (over: Partial<DriverView> = {}): DriverView => ({
  enabled: true, state: 'running', capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 1, limit: 3 }, { kind: 'servers', used: 1, limit: 2 }, { kind: 'cpu', used: 41, limit: 80 }, { kind: 'mem', used: 70, limit: 85 }] },
  sessions: SESSIONS, servers: SERVERS, workspace: { root: '~/.xe/reactor/worktrees', worktrees: 2, branches: 5, diskMB: 640 }, ...over,
});
const run = (id: string, over: Partial<Run> = {}): Run => ({ id, key: 'acme/api#54', kind: 'sweep', backend: 'sdk', startedAt: at(180_000), status: 'running', cpu: 12, memMB: 340, servers: 0, attempt: 1, ...over });
const c = (label: string, memMB: number, over: Partial<Consumer> = {}): Consumer => ({ label, procs: 1, reactor: 0, memMB, memPct: memMB / 100, cpu: memMB / 100, ...over });
const usage = (mem: Consumer[]): Usage => ({ ok: true, mem, cpu: mem, servers: { reactor: 1, other: 2 }, sessions: { reactor: 1, other: 2 } });

/** A host over a driver the test steers. */
function drive(v: DriverView = view(), runs: Run[] = [run('run-1')], u: Usage = usage([c('Google Chrome', 3174), c('Claude', 2458)])) {
  const s = { view: v, runs };
  const host = {
    driver: vi.fn(async () => structuredClone(s.view)),
    runs: vi.fn(async () => structuredClone(s.runs)),
    pauseDriver: vi.fn(async () => structuredClone(s.view)),
    preflight: vi.fn(async () => ({ ok: true, checks: [] })),
    stopRun: vi.fn(async () => undefined),
    onRuns: vi.fn(() => () => undefined),
    driverUsage: vi.fn(async () => structuredClone(u)),
    policy: vi.fn(async () => ({ file: '/x', values: {}, repos: [] })),
  };
  return { s, host };
}
const open = async (d = drive(), tab = '') => {
  history.replaceState(null, '', tab ? `#/monitoring/${tab}` : '#/monitoring');
  const r = rig([mk(1, 'review')], {}, {}, d.host as never);
  render(<QueuePage host={r.h} now={() => NOW} />);
  await ready();
  return { ...d, r, main: await screen.findByRole('main', { name: 'Monitoring' }) };
};
const named = () => a11yFaults();
const section = (main: HTMLElement, name: string) => within(main).findByRole('region', { name });
/** The dialog of Fluent mounts after its motion, which takes longer on a busy machine. */
const SLOW = { timeout: 5000 };
/**
 * The Stop check. Tabster, the focus manager of Fluent, hides the dialog from assistive technology a moment after it opens in jsdom:
 * jsdom has no layout, so Tabster finds no visible focus in the modal and drops it as the active one. The query reads the label of the dialog and not its
 * accessible name, because a hidden dialog can answer no name, so it does not race that timer.
 */
const stopCheck = (name?: string) => waitFor(() => {
  const d = [...document.querySelectorAll<HTMLElement>('[role=alertdialog]')].find((x) => !name || x.getAttribute('aria-label') === name);
  if (!d) throw new Error(`No dialog: ${name ?? 'any'}`);
  return d;
}, SLOW);
const rowsOf = (el: HTMLElement) => within(el).getAllByRole('row').slice(1);

beforeEach(() => { localStorage.clear(); history.replaceState(null, '', '/'); });
afterEach(() => { cleanup(); });

describe('the top users', () => {
  /** @req FR:reactor/sweep-driver/monitor.usage.case */
  it('merges names that differ only in case, adds their figures, and keeps the name with capitals', () => {
    const m = mergeCase([c('claude', 100, { procs: 2 }), c('Docker', 150), c('Claude', 200, { reactor: 1 })], 'mem');
    expect(m.map((x) => [x.label, x.memMB, x.procs, x.reactor])).toEqual([['Claude', 300, 3, 1], ['Docker', 150, 1, 0]]);
  });

  /** @req FR:reactor/sweep-driver/monitor.usage.top */
  it('shows the top 5, or the first 3, a more row, and Reactor when Reactor is not in the top 5', () => {
    const many = Array.from({ length: 12 }, (_, i) => c(`App ${i + 1}`, 1000 - i * 10));
    const label = (r: ReturnType<typeof topRows>[number]) => (r.kind === 'more' ? '⋯' : r.reactor ? `*${r.c.label}` : r.c.label);
    expect(topRows([...many, c('Reactor', 5)], 'mem').map(label)).toEqual(['App 1', 'App 2', 'App 3', '⋯', '*Reactor']);
    expect(topRows([...many, c('Reactor', 995)], 'mem').map(label)).toEqual(['App 1', '*Reactor', 'App 2', 'App 3', 'App 4']);
    expect(topRows(many, 'mem')).toHaveLength(5);
  });
});

describe('monitoring capacity', () => {
  /**
   * @req FR:reactor/sweep-driver/monitor.meters
   * @req FR:reactor/sweep-driver/monitor.tabs
   * @req FR:reactor/sweep-driver/monitor.order
   */
  it('shows five tabs, and the Overview holds the Activity, GitHub, and System KPI sections', async () => {
    const user = userEvent.setup();
    const { main } = await open();
    // Real tabs: a tablist of five tab buttons, not a switch.
    expect(within(main).getByRole('tablist')).toBeInTheDocument();
    expect(within(main).getAllByRole('tab').map((x) => x.getAttribute('value'))).toEqual(['overview', 'activity', 'github', 'system', 'history']);
    expect(within(main).queryByRole('group', { name: /scope/i })).toBeNull();
    expect(within(main).getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    for (const name of ['Activity', 'System']) await section(main, name);
    const act = await section(main, 'Activity');
    expect(within(act).getAllByRole('meter').map((m) => m.getAttribute('aria-label'))).toEqual(['Sessions', 'Servers', 'Reactor working folders']);
    const sys = await section(main, 'System');
    expect(within(sys).getAllByRole('meter').map((m) => m.getAttribute('aria-label'))).toEqual(['CPU', 'Memory', 'Disk used']);
    await user.click(within(main).getByRole('tab', { name: 'History' }));
    expect(await section(main, 'History')).toBeTruthy();
    expect(within(main).queryByRole('region', { name: 'Activity' })).toBeNull();
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.system
   * @req FR:reactor/sweep-driver/monitor.usage.top
   * @req FR:reactor/sweep-driver/usage.readonly
   */
  it('lists the top CPU and memory users side by side on the System tab, with Reactor marked and every row the same height', async () => {
    const many = Array.from({ length: 11 }, (_, i) => c(`App ${i + 1}`, 1000 - i * 10));
    const d = drive(view(), [run('run-1')], usage([...many, c('reactor', 50, { procs: 3, reactor: 3 })]));
    const { main } = await open(d, 'system');
    await waitFor(() => expect(d.host.driverUsage).toHaveBeenCalledWith(7));
    const lists = await within(main).findAllByRole('region', { name: /^Top (memory|CPU) users$/ });
    expect(lists.map((r) => within(r).getByRole('heading').textContent).sort()).toEqual(['Top CPU users', 'Top memory users']);
    const mem = await within(lists.find((r) => /memory/.test(r.textContent ?? ''))!).findAllByRole('listitem');
    expect(mem.every((li) => li.classList.contains('rx-urow'))).toBe(true);
    expect(mem.some((li) => /^\+\d+ others$/.test(li.getAttribute('aria-label') ?? ''))).toBe(true);
    expect(mem.find((li) => li.hasAttribute('data-reactor'))?.textContent).toContain('reactor');
  });

  /** @req FR:reactor/sweep-driver/usage.block */
  /** @req FR:reactor/sweep-driver/usage.a11y */
  it('ranks each user with its figure, bar, process count, and who started it, with the bars hidden from assistive technology', async () => {
    const d = drive(view(), [run('run-1')], usage([c('Editor', 900, { procs: 4 }), c('node', 300, { procs: 2, reactor: 2 }), c('shell', 100, { procs: 3, reactor: 1 })]));
    const { main } = await open(d, 'system');
    const mem = await within(main).findByRole('region', { name: 'Top memory users' });
    const rows = within(mem).getAllByRole('listitem');
    expect(rows[0]!.textContent).toContain('Editor');
    expect(rows[0]!.textContent).toContain('4 processes');
    expect(rows[0]!.textContent).not.toContain('Reactor');
    expect(rows.find((li) => li.textContent?.includes('node'))!.textContent).toContain('By Reactor');
    expect(rows.find((li) => li.textContent?.includes('shell'))!.textContent).toContain('Partly by Reactor');
    for (const li of rows) expect(li.querySelector('.rx-ubar')!.getAttribute('aria-hidden')).toBe('true');
    expect(within(mem).getByRole('heading').textContent).toBe('Top memory users');
  });
  /** @req FR:reactor/sweep-driver/monitor.system */
  it('shows seven rows with Reactor in them when it ranks in the top seven, else the top five, +n others, and Reactor', async () => {
    const many = Array.from({ length: 10 }, (_, i) => c(`App ${i + 1}`, 1000 - i * 10));
    const rowsOf2 = async (list: Consumer[]) => {
      const { main } = await open(drive(view(), [run('run-1')], { ...usage(list), memOthers: 4 } as Usage), 'system');
      const mem = await within(main).findByRole('region', { name: 'Top memory users' });
      return within(mem).findAllByRole('listitem');
    };
    const out = await rowsOf2([...many, c('reactor', 995, { procs: 3, reactor: 3 })]);
    expect(out).toHaveLength(7);
    expect(out.some((li) => li.hasAttribute('data-reactor'))).toBe(true);
    expect(out.some((li) => /others$/.test(li.getAttribute('aria-label') ?? ''))).toBe(false);
    cleanup();
    const low = await rowsOf2([...many, c('reactor', 50, { procs: 3, reactor: 3 })]);
    expect(low).toHaveLength(7);
    expect(/^\+\d+ others$/.test(low[5]!.getAttribute('aria-label') ?? '')).toBe(true);
    expect(low[6]).toHaveAttribute('data-reactor', 'true');
    expect(new Set(low.map((li) => li.className.split(' ').includes('rx-urow'))).size).toBe(1);
  });

  /**
   * @req FR:reactor/sweep-driver/usage.block.fail
   * @req FR:reactor/sweep-driver/usage.block.windows
   */
  it('says when the list cannot be read, and that Windows shows memory only', async () => {
    await open(drive(view(), [], { ...usage([]), ok: false }), 'system');
    expect((await screen.findAllByText('Cannot read the process list.')).length).toBeGreaterThan(0);
    cleanup();
    await open(drive(view(), [], { ...usage([c('Docker', 900)]), memOnly: true, cpu: [] }), 'system');
    expect(await screen.findByText('Windows shows memory only per process.')).toBeTruthy();
  });
});

describe('monitoring sessions', () => {
  /**
   * @req FR:reactor/sweep-driver/monitor.procs
   * @req FR:reactor/sweep-driver/monitor.procs.active
   * @req FR:reactor/sweep-driver/monitor.procs.workspace
   * @req FR:reactor/sweep-driver/usage.block.count
   * @req FR:reactor/sweep-driver/governor.census.list
   */
  it('shows the count and the workspace, Reactor only by default, and Stop only on the rows Reactor can stop', async () => {
    const user = userEvent.setup();
    const d = await open(undefined, 'activity');
    const ses = await section(d.main, 'Sessions');
    expect(ses.querySelector('.rx-ssum')?.textContent?.replace(/\u2060/g, '')).toBe('2 working folders · 5 branches · 640 MB on disk');
    expect(within(ses).getByRole('button', { name: 'Information' })).toBeTruthy();
    const pick = (name: string) => within(within(ses).getByRole('group', { name: 'Show' })).getByRole('button', { name });
    expect(pick('Reactor (1 of 3)')).toHaveAttribute('aria-pressed', 'true');
    expect(pick('Other (2)')).toHaveAttribute('aria-pressed', 'false');
    expect(within(ses).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Name', 'Kind', 'Age', 'Memory', 'Status', 'Stop']);
    expect(rowsOf(ses).map((r) => r.textContent)).toEqual(['Sweep on api#54Reactor run3 min ago410 MBActiveStop']);
    await user.click(pick('All'));
    expect(rowsOf(ses).map((r) => r.querySelector('th')?.textContent)).toEqual(['Sweep on api#54', 'catalyst', 'Fix the login redirect']);
    expect(within(ses).getAllByRole('button', { name: /^Stop / })).toHaveLength(1);
    // With no row to stop, the table has no Stop column.
    await user.click(pick('Other (2)'));
    expect(within(ses).getAllByRole('columnheader')).toHaveLength(5);
    expect(rowsOf(ses)).toHaveLength(2);
    await user.click(pick('Reactor (1 of 3)'));
    // Stop asks first, and says what it loses; Keep running stops nothing.
    await user.click(within(ses).getByRole('button', { name: 'Stop Sweep on api#54' }));
    const ask = await stopCheck('Stop Sweep on api#54?');
    expect(ask.textContent).toContain('Stopping loses the tokens this session spent.');
    expect(within(ask).queryByRole('button', { name: 'Stop and save', hidden: true })).toBeNull();
    await user.click(within(ask).getByRole('button', { name: 'Keep running', hidden: true }));
    // The dialog leaves after its motion; a click before then lands on its backdrop.
    await waitFor(() => expect(document.querySelector('.fui-DialogSurface, .fui-DialogSurface__backdrop')).toBeNull(), SLOW);
    expect(d.host.stopRun).not.toHaveBeenCalled();
    await user.click(await within(ses).findByRole('button', { name: 'Stop Sweep on api#54' }));
    await user.click(within(await stopCheck()).getByRole('button', { name: 'Stop', hidden: true }));
    expect(d.host.stopRun).toHaveBeenCalledWith('run-1');
    await waitFor(() => expect(screen.queryByRole('alertdialog', { hidden: true })).toBeNull());
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.procs.detail
   * @req FR:reactor/sweep-driver/monitor.flyout
   */
  it('opens the details of a session from anywhere on its row, with Stop only for a Reactor session', async () => {
    const user = userEvent.setup();
    const d = await open(undefined, 'activity');
    const ses = await section(d.main, 'Sessions');
    await user.click(within(ses).getByText('Reactor run'));
    const fly = await screen.findByRole('dialog', { name: 'Sweep on api#54' }, SLOW);
    const facts = Object.fromEntries([...fly.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]));
    expect(facts).toMatchObject({ Folder: 'run-1', 'Started from': 'catalyst', CPU: '13%', Memory: '410 MB', 'Process ID': '4101', 'Started by': 'Reactor' });
    expect(fly.textContent).toContain('node vite …');
    expect(within(fly).queryByRole('button', { name: /Claude Desktop/ })).toBeNull();
    await user.click(within(fly).getByRole('button', { name: 'Stop' }));
    await user.click(within(await stopCheck()).getByRole('button', { name: 'Stop', hidden: true }));
    expect(d.host.stopRun).toHaveBeenCalledWith('run-1');
    // The page stays hidden to the tree until both dialogs have left.
    await waitFor(() => expect(document.querySelector('.fui-DialogSurface')).toBeNull(), SLOW);
    await user.click(within(await within(ses).findByRole('group', { name: 'Show' })).getByRole('button', { name: 'All' }));
    within(ses).getByRole('button', { name: 'Details of Fix the login redirect' }).focus();
    await user.keyboard('{Enter}');
    const out = await screen.findByRole('dialog', { name: 'Fix the login redirect' }, SLOW);
    expect(within(out).queryByRole('button', { name: 'Stop' })).toBeNull();
    expect(out.textContent).toContain('Outside Reactor');
  });

  /** @req FR:reactor/sweep-driver/monitor.procs.stop */
  it('offers Stop and save beside Stop only while the host reports it, in the check and in the details', async () => {
    const user = userEvent.setup();
    const saving = SESSIONS.map((x) => (x.id === 'run-1' ? { ...x, canSaveStop: true } : x));
    const d = await open(drive(view({ sessions: saving })), 'activity');
    const ses = await section(d.main, 'Sessions');
    await user.click(within(ses).getByRole('button', { name: 'Stop Sweep on api#54' }));
    const ask = await stopCheck('Stop Sweep on api#54?');
    await user.click(within(ask).getByRole('button', { name: 'Stop and save', hidden: true }));
    expect(d.host.stopRun).toHaveBeenCalledWith('run-1', { save: true });
    await waitFor(() => expect(document.querySelector('.fui-DialogSurface, .fui-DialogSurface__backdrop')).toBeNull(), SLOW);
    await user.click(within(ses).getByText('Reactor run'));
    const fly = await screen.findByRole('dialog', { name: 'Sweep on api#54' }, SLOW);
    expect(within(fly).getAllByRole('button').map((b) => b.textContent).filter((x) => /stop/i.test(x ?? ''))).toEqual(['Stop and save', 'Stop']);
  });

  /** @req FR:reactor/sweep-driver/monitor.procs.cloud */
  it('shows the cloud sessions apart, with their own count and no memory, and links to each one', async () => {
    const user = userEvent.setup();
    const cloud: Session = { id: 'run-9', name: 'Review on web#7', kind: 'cloud', kindLabel: 'Cloud', folder: '', startedAt: at(300_000), cpu: 0, memMB: 0, status: 'active', owner: 'reactor', pid: 0, stoppable: false, url: 'https://claude.ai/code/session_9' };
    const d = await open(drive(view({ sessions: [...SESSIONS, cloud] })), 'activity');
    const ses = await section(d.main, 'Sessions');
    expect(ses.querySelector('.rx-ssum')?.textContent).toMatch(/^1 cloud · /);
    // Cloud sessions use no capacity here, so the Reactor count leaves them out.
    expect(within(ses).getByRole('button', { name: 'Reactor (1 of 3)' })).toBeTruthy();
    const local = within(ses).getByRole('table', { name: 'Sessions on this computer' });
    expect(local.textContent).not.toContain('web#7');
    const tbl = within(ses).getByRole('table', { name: 'Cloud sessions' });
    expect(within(tbl).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Name', 'Kind', 'Age', 'Status']);
    expect(rowsOf(tbl).map((r) => r.textContent)).toEqual(['Review on web#7Cloud5 min agoActive']);
    await user.click(within(tbl).getByText('Cloud'));
    const fly = await screen.findByRole('dialog', { name: 'Review on web#7' }, SLOW);
    expect([...fly.querySelectorAll('dt')].map((x) => x.textContent)).not.toContain('Memory');
    await user.click(within(fly).getByRole('button', { name: 'Open session' }));
    expect(d.r.h.open).toHaveBeenCalledWith('https://claude.ai/code/session_9', { external: true });
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.procs.command
   * @req FR:reactor/sweep-driver/monitor.procs.detail
   */
  it('keeps Windows paths and long commands whole on hover and cut in the row', async () => {
    const user = userEvent.setup();
    const win: Session = { ...SESSIONS[1]!, name: 'C:\\Users\\dev\\source\\repos\\a-very-long-project-name-that-keeps-going-and-going', folder: 'a-very-long-project-name-that-keeps-going-and-going' };
    const srv: Server = { ...SERVERS[1]!, command: 'C:\\Program Files\\nodejs\\node.exe C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\vite\\bin\\vite.js …' };
    const { main } = await open(drive(view({ sessions: [win], servers: [srv] })), 'activity');
    const ses = await section(main, 'Sessions');
    const name = within(ses).getByTitle(win.name);
    expect(name.closest('th')).toHaveClass('rx-cmd');
    const row = within(await section(main, 'Servers')).getByTitle(srv.command);
    expect(row.closest('td')).toHaveClass('rx-cmd');
    await user.click(name);
    const fly = await screen.findByRole('dialog', { name: win.name }, SLOW);
    expect(within(fly).getByTitle(srv.command)).toHaveClass('rx-cutc');
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.procs.once
   * @req FR:reactor/sweep-driver/monitor.table
   */
  it('lists an active run once in Sessions, also before the host lists it, and a finished run in History only', async () => {
    const user = userEvent.setup();
    const { main } = await open(drive(view({ sessions: [] }), [run('abc123', { key: 'acme/app#12', kind: 'review' }), run('zzz999', { status: 'done', key: 'acme/app#9', endedAt: at(1000) })]), 'activity');
    const ses = await section(main, 'Sessions');
    await waitFor(() => expect(rowsOf(ses).map((r) => r.querySelector('th')?.textContent)).toEqual(['Review on app#12']));
    expect(ses.textContent).not.toContain('app#9');
    await user.click(within(main).getByRole('tab', { name: 'History' }));
    const hist = await screen.findByRole('list', { name: 'History' });
    expect(hist.textContent).toContain('app#9');
    expect(hist.textContent).not.toContain('app#12');
  });

  /** @req FR:reactor/sweep-driver/monitor.procs.empty */
  it('says only None in an empty list, and Nothing to display in an empty History', async () => {
    const user = userEvent.setup();
    const { main } = await open(drive(view({ sessions: [], servers: [] }), []), 'activity');
    const ses = await section(main, 'Sessions');
    expect(rowsOf(ses).map((r) => r.textContent)).toEqual(['None']);
    await user.click(within(ses).getByRole('button', { name: 'All' }));
    expect(rowsOf(ses).map((r) => r.textContent)).toEqual(['None']);
    expect(rowsOf(await section(main, 'Servers')).map((r) => r.textContent)).toEqual(['None']);
    expect(rowsOf(await section(main, 'Queued for AI')).map((r) => r.textContent)).toEqual(['None']);
    await user.click(within(main).getByRole('tab', { name: 'History' }));
    expect((await section(main, 'History')).querySelector('.rx-note')).toHaveTextContent(/^Nothing to display$/);
  });

  /** @req FR:reactor/sweep-driver/monitor.procs.active */
  it('shows Stop as a plain control in the end cell of the row', async () => {
    const { main } = await open(undefined, 'activity');
    const stop = within(await section(main, 'Sessions')).getByRole('button', { name: 'Stop Sweep on api#54' });
    expect(stop).toHaveClass('rx-stopb');
    expect(stop.closest('td')).toHaveClass('rx-end');
  });
});

describe('monitoring servers', () => {
  /** @req FR:reactor/sweep-driver/monitor.procs.command */
  it('finds the session that started a server by its id, else by its folder', () => {
    expect(originOf(SERVERS[1]!, SESSIONS)?.id).toBe('run-1');
    expect(originOf(SERVERS[0]!, SESSIONS)?.id).toBe('pid:3001');
    expect(originOf(SERVERS[2]!, SESSIONS)).toBeUndefined();
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.procs
   * @req FR:reactor/sweep-driver/monitor.procs.command
   * @req FR:reactor/sweep-driver/monitor.procs.server
   * @req FR:reactor/sweep-driver/monitor.flyout
   */
  /** @req FR:reactor/sweep-driver/servers.context
   *  @req FR:reactor/sweep-driver/servers.stop */
  it('shows the PR, kind, and address of a Reactor server, and stops it after a confirm, with the reason of a refusal', async () => {
    const user = userEvent.setup();
    const d = drive();
    const stopServer = vi.fn(async () => ({ ok: false, reason: 'This server was not started by Reactor, so Reactor does not stop it.' }));
    (d.host as Record<string, unknown>).stopServer = stopServer;
    (d.host as Record<string, unknown>).confirm = vi.fn(async () => true);
    const { main } = await open(d, 'activity');
    const srv = await section(main, 'Servers');
    const row = rowsOf(srv)[0]!;
    expect(row.textContent).toContain('Live test');
    const pr = within(row).getByRole('link', { name: /api.*54/ });
    expect(pr).toHaveAttribute('href', 'https://github.com/acme/api/pull/54');
    expect(within(row).getByRole('link', { name: 'localhost:5173' })).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: /Stop/ }));
    await waitFor(() => expect(stopServer).toHaveBeenCalledWith(4120));
    expect(await screen.findByText(/not started by Reactor/)).toBeInTheDocument();
  });
  it('shows the command, port, and origin, Reactor only by default, and opens the details of a server', async () => {
    const user = userEvent.setup();
    const { main, r } = await open(undefined, 'activity');
    const srv = await section(main, 'Servers');
    const pick = (name: string) => within(within(srv).getByRole('group', { name: 'Show' })).getByRole('button', { name });
    expect(pick('Reactor (1 of 2)')).toHaveAttribute('aria-pressed', 'true');
    expect(within(srv).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Command', 'Port', 'Origin', 'Open']);
    expect(rowsOf(srv).map((r) => r.textContent)).toEqual([expect.stringContaining('node vite …5173')]);
    expect(srv.querySelector('td.rx-cmd code')).toHaveAttribute('title', 'node vite …');
    await user.click(pick('Other (2)'));
    expect(rowsOf(srv).map((r) => r.textContent)).toEqual([expect.stringContaining('python -m http.server …'), expect.stringContaining('node next dev …3000')]);
    // @req FR:reactor/sweep-driver/servers.context
    expect(rowsOf(srv).map((r) => r.textContent)[1]).toContain('Other');
    expect(within(srv).queryByRole('button', { name: /Stop/ })).toBeNull();
    // The server address opens in the pane, and a server with no session names its folder. @req FR:reactor/sweep-driver/monitor.procs.context
    await user.click(within(srv).getByRole('link', { name: 'localhost:3000' }));
    expect(r.h.open).toHaveBeenCalledWith('http://localhost:3000');
    await user.click(within(srv).getByText('3000'));
    const fly = await screen.findByRole('dialog', { name: 'node next dev …' }, SLOW);
    expect(fly.textContent).toContain('Fix the login redirect · Claude Desktop');
    expect(fly.textContent).toContain('web');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(within(srv).getByText('python -m http.server …'));
    const none = await screen.findByRole('dialog', { name: 'python -m http.server …' }, SLOW);
    expect(none.textContent).toContain('No session started this server.');
    expect(none.textContent).not.toContain('Folder');
  });
});

describe('waiting for capacity', () => {
  /**
   * @req FR:reactor/sweep-driver/why.waiting
   * @req FR:reactor/sweep-driver/why.card.held
   */
  it('says the reason with the reason on Monitoring and on the ring', async () => {
    const { main } = await open(drive(view({ state: 'waiting', hold: 'load', reason: 'Memory 90% is over 85%.' })), 'system');
    await waitFor(() => expect(main.textContent).toContain('Memory 90% is over 85%.'));
    expect(main.textContent).not.toMatch(/\bHeld\b/);
    expect(screen.getByRole('button', { name: /^Sweep: Running · Memory 90%/ })).toBeTruthy();
  });
});

describe('a cloud run with no result', () => {
  /** @req FR:reactor/sweep-driver/cloud.track.repoll */
  it('offers Check for a result in its details, reads the PR once, and says what it found', async () => {
    const user = userEvent.setup();
    const none = run('cloud-1', { backend: 'cloud', status: 'failed', key: 'acme/api#60', endedAt: at(60_000), error: 'No result in 60 min. Open the session: https://claude.ai/code/s1' });
    const local = run('local-1', { status: 'failed', key: 'acme/api#61', endedAt: at(30_000), error: 'Exit 1' });
    const d = drive(view(), [none, local]);
    const host = { ...d.host, recheckCloudRun: vi.fn(async () => ({ found: true })) };
    await open({ ...d, host }, 'history');
    const hist = await screen.findByRole('list', { name: 'History' }, SLOW);
    await user.click(within(hist).getByText('Sweep on api#61'));
    const plain = await screen.findByRole('dialog', { name: 'Sweep on api#61' }, SLOW);
    expect(within(plain).queryByRole('button', { name: 'Check for a result' })).toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(within(hist).getByText('Sweep on api#60'));
    const fly = await screen.findByRole('dialog', { name: 'Sweep on api#60' }, SLOW);
    await user.click(within(fly).getByRole('button', { name: 'Check for a result' }));
    expect(host.recheckCloudRun).toHaveBeenCalledWith('cloud-1');
    expect(await within(fly).findByText('Found the result. The run is done.', {}, SLOW)).toBeTruthy();
  });
});

describe('the Auto-sweep worklist and setting changes', () => {
  /** @req FR:reactor/sweep-driver/monitor.queued.auto */
  it('shows the PRs Auto-sweep waits to start as one line in the Queued for AI header, with no rows', async () => {
    const { main } = await open(drive(view({ autoWaiting: 4 })), 'activity');
    const q = await section(main, 'Queued for AI');
    expect(q.querySelector('.rx-lab')?.textContent).toContain('Auto-sweep: 4 PRs queued');
    expect(q.querySelector('.rx-lab')?.textContent).toMatch(/Auto-sweep: 4 PRs queued · 4 queued · 0 retrying later/);
    expect(within(q).getByText('None')).toBeTruthy();
    cleanup();
    const none = await open(drive(view({ autoWaiting: 0 })), 'activity');
    expect((await section(none.main, 'Queued for AI')).textContent).not.toContain('Auto-sweep:');
  });

  /**
   * @req FR:reactor/sweep-driver/monitor.table.config
   * @req FR:reactor/sweep-driver/config.history
   */
  it('shows each setting change in History in plain words, old to new, with its key and a settings icon, apart from the runs', async () => {
    const notes = [
      { at: at(60_000), key: 'queue.agent.maxSessions', kind: 'config' as const, text: 'You changed queue.agent.maxSessions from 3 to 5.', from: '3', to: '5', by: 'owner' as const },
      { at: at(30_000), key: 'queue.agent.custom', kind: 'config' as const, text: 'You set queue.agent.custom to x.', from: '', to: 'x', by: 'owner' as const },
    ];
    const { main } = await open(drive(view({ notes }), [run('done-1', { status: 'done', endedAt: at(90_000) })]), 'history');
    const hist = await within(main).findByRole('list', { name: 'History' }, SLOW);
    const cfg = [...hist.querySelectorAll('li[data-kind=config]')];
    expect(cfg.map((li) => li.querySelector('.rx-grow')?.textContent)).toEqual(['queue.agent.custom: not set → x', 'Max sessions: 3 → 5']);
    expect(cfg[1]!.querySelector('code')?.textContent).toBe('queue.agent.maxSessions');
    expect(cfg.every((li) => li.querySelector('.rx-hico svg'))).toBe(true);
    expect(cfg.some((li) => li.querySelector('button'))).toBe(false);
    expect(hist.querySelectorAll('li[data-kind=run] button')).toHaveLength(1);
  });

  /** @req FR:reactor/sweep-driver/monitor.table.step */
  it('shows each click and check in History with an icon, the friendly repo, the PR and its title, and the outcome, and opens a details flyout', async () => {
    const user = userEvent.setup();
    const notes = [
      { at: at(60_000), key: 'acme/web#8', kind: 'action' as const, text: 'Snooze', action: 'snooze', outcome: 'failed' as const, cause: 'GitHub said no. '.repeat(8).trim(), repo: 'acme/web', number: 8, title: 'Fix login', when: '2026-12-18 09:30 PST' },
      { at: at(30_000), key: 'acme/app#3', kind: 'check' as const, text: 'Status update', action: 'update-status', outcome: 'done' as const, repo: 'acme/app', number: 3, title: 'Add search' },
    ];
    const d = await open(drive(view({ notes }), []), 'history');
    const { main } = d;
    const hist = await within(main).findByRole('list', { name: 'History' }, SLOW);
    const rows = [...hist.querySelectorAll('li[data-kind=step]')];
    expect(rows).toHaveLength(2);
    expect(rows.every((li) => li.querySelector('.rx-hico svg'))).toBe(true);
    expect(rows[0]!.textContent).toContain('Status update');
    expect(rows[0]!.textContent).toContain('app');
    expect(rows[0]!.textContent).not.toContain('acme/');
    expect(rows[0]!.textContent).toContain('3');
    expect(rows[0]!.textContent).toContain('Add search');
    expect(rows[1]!.textContent).toContain('Failed');
    await user.click(rows[1]!.querySelector('button')!);
    const dlg = await screen.findByRole('dialog', { hidden: true });
    expect(dlg.textContent).toContain('GitHub said no.');
    expect(dlg.textContent).toContain('2026-12-18 09:30 PST');
    expect(within(dlg).getByRole('link', { name: 'web' })).toBeTruthy();
    await user.click(within(dlg).getByRole('link', { name: / 8$/ }));
    expect(d.r.h.open).toHaveBeenCalledWith('https://github.com/acme/web/pull/8');
  });
});

describe('monitoring order', () => {
  /**
   * @req FR:reactor/sweep-driver/monitor.order
   * @req FR:reactor/sweep-driver/monitor.queued
   */
  it('shows Queued for AI, Sessions, and Servers in order on Activity, and GitHub reads on the GitHub tab', async () => {
    const d = drive();
    const { main } = await open({ ...d, host: { ...d.host, polling: vi.fn(async () => ({ repos: [], budget: { core: { remaining: 1, limit: 2, resetAt: '' } } })) } as never }, 'activity');
    await section(main, 'Queued for AI');
    const heads = within(main).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(heads.filter((h) => ['Queued for AI', 'Sessions', 'Servers'].includes(h ?? ''))).toEqual(['Queued for AI', 'Sessions', 'Servers']);
    await userEvent.setup().click(within(main).getByRole('tab', { name: 'GitHub' }));
    await section(main, 'GitHub reads');
  });
});

describe('GitHub reads', () => {
  const pv = (over: Partial<PollView> = {}): PollView => ({ repos: [{ repo: 'acme/api', nextAt: new Date(NOW + 180_000).toISOString(), running: 0 }, { repo: 'acme/web', nextAt: new Date(NOW + 600_000).toISOString(), running: 0 }], budget: { core: { remaining: 4900, limit: 5000, resetAt: '' }, graphql: { remaining: 2100, limit: 5000, resetAt: '' } }, ...over });
  /** @req FR:reactor/sweep-driver/monitor.checks */
  it('gives the earliest next check and the GraphQL requests left, the quota hold in place of the next check, and nothing with no data', () => {
    expect(checksFacts(pv(), NOW)).toEqual({ next: 'In 3 min', left: '2,100 of 5,000' });
    expect(checksFacts(pv({ repos: [{ repo: 'a/b', nextAt: new Date(NOW + 20_000).toISOString(), running: 1 }] }), NOW).next).toBe('In under a minute');
    expect(checksFacts(pv({ repos: [{ repo: 'a/b', nextAt: new Date(NOW - 1).toISOString(), running: 0 }], budget: {} }), NOW)).toEqual({ next: 'Now' });
    expect(checksFacts(pv({ heldUntil: new Date(NOW + 3_600_000).toISOString() }), NOW).next).toMatch(/^Waits for the GitHub rate limit until .+$/);
    expect(checksFacts({ repos: [], budget: {} }, NOW)).toEqual({});
    expect(checksFacts(null, NOW)).toEqual({});
  });
  /** @req FR:reactor/sweep-driver/monitor.checks */
  it('shows the section last with Next read and Requests left rows, no line under Capacity, and no section when the host has none', async () => {
    const d = drive();
    const polling = vi.fn(async () => pv());
    const m = await open({ ...d, host: { ...d.host, polling } as never }, 'github');
    const sec = await section(m.main, 'GitHub reads');
    await waitFor(() => expect(within(sec).getAllByRole('term').map((x) => x.textContent)).toEqual(['Next read', 'Requests left']));
    expect(within(sec).getAllByRole('definition').map((x) => x.textContent)).toEqual(['In 3 min', '2,100 of 5,000']);
    cleanup();
    const n = await open(undefined, 'github');
    await within(n.main).findByRole('tab', { name: 'GitHub' });
    expect(within(n.main).queryByRole('region', { name: 'GitHub reads' })).toBeNull();
  });
});

describe('memory of Reactor in the details flyout', () => {
  const reactor = {
    totalMB: 1370, parts: [{ id: 'host', label: 'App host', memMB: 424 }, { id: 'board', label: 'Board window', memMB: 411 }, { id: 'pane', label: 'PR browser', memMB: 315 }, { id: 'gpu', label: 'Graphics', memMB: 125 }, { id: 'network', label: 'Network', memMB: 95 }],
    host: { rssMB: 424, heapMB: 180, externalMB: 12, arrayBuffersMB: 4, caches: [{ name: 'GitHub answers', entries: 900, approxMB: 40 }, { name: 'History notes', entries: 120 }] },
    trend: [1200, 1250, 1300, 1370], trendFrom: new Date(NOW).toISOString(), growth: 'Reactor memory rose 25% in the last hour with no new data.',
  };
  /**
   * @req FR:reactor/sweep-driver/monitor.usage.reactor
   * @req FR:reactor/sweep-driver/monitor.usage.trend
   */
  it('shows the parts of Reactor in plain words under the memory list, the app host numbers, and each cache, with a trend line and the growth sentence', async () => {
    const user = userEvent.setup();
    const u = { ...usage([c('Google Chrome', 3000), c('Reactor', 1370, { procs: 5, reactor: 5 })]), reactor };
    const d = drive(view(), [run('run-1')], u);
    const { main } = await open(d, 'system');
    const fly = await within(main).findByRole('region', { name: 'Top memory users' });
    expect(await within(fly).findAllByTestId('reactor-trend')).toHaveLength(1);
    expect(fly).toHaveTextContent('Reactor memory rose 25% in the last hour with no new data.');
    // The parts show under the list, with no toggle.
    expect(within(fly).queryByRole('button', { name: 'Reactor' })).toBeNull();
    const inside = within(fly).getByRole('group', { name: 'Inside Reactor' });
    expect(fly.querySelector('.rx-ulist')!.compareDocumentPosition(inside) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...inside.querySelectorAll('.rx-rxl > li > .rx-rxn')].map((x) => x.textContent)).toEqual(['App host', 'Board window', 'PR browser', 'Graphics', 'Network']);
    // One colored segment and one dot for each part, and the app host nests its heap and caches.
    expect(inside.querySelectorAll('.rx-rxs')).toHaveLength(5);
    expect(inside.querySelectorAll('.rx-rxl > li > .rx-rxd')).toHaveLength(5);
    const kids = [...inside.querySelectorAll('.rx-rxk li')].map((li) => li.textContent);
    expect(kids).toEqual(['Heap180 MB', 'External12 MB', 'Array buffers4 MB', 'GitHub answers40 MB', 'History notes120 entries']);
    expect(inside.querySelector('.rx-rxh')).toHaveTextContent('Reactor');
  });
});

describe('CPU of Reactor in the CPU flyout', () => {
  const parts = (cpu: boolean) => ({
    totalMB: 900, parts: [{ id: 'host', label: 'App host', memMB: 400, ...(cpu ? { cpu: 3.5 } : {}) }, { id: 'board', label: 'Board window', memMB: 500, ...(cpu ? { cpu: 1.2 } : {}) }],
    host: { rssMB: 400, heapMB: 100, externalMB: 1, arrayBuffersMB: 1, caches: [] }, trend: [],
  });
  /**
   * @req FR:reactor/sweep-driver/monitor.usage.reactor.cpu
   * @req FR:reactor/sweep-driver/monitor.usage.case
   */
  it('shows the CPU of each part of Reactor only when the host gives it, and one row for claude and Claude', async () => {
    const user = userEvent.setup();
    const list = [c('claude', 300), c('Claude', 200), c('Reactor', 100, { reactor: 2 })];
    const show = async (cpu: boolean) => {
      const { main } = await open(drive(view(), [], { ...usage(list), reactor: parts(cpu) }), 'system');
      return within(main).findByRole('region', { name: 'Top CPU users' });
    };
    const yes = await show(true);
    const rows = await within(yes).findAllByRole('listitem');
    expect(rows.filter((li) => /claude/i.test(li.querySelector('.rx-urow-n')?.textContent ?? ''))).toHaveLength(1);
    const inside = within(yes).getByRole('group', { name: 'Inside Reactor' });
    expect(inside).toHaveTextContent('App host');
    expect(inside).toHaveTextContent('3.5%');
    cleanup();
    const no = await show(false);
    await within(no).findAllByRole('listitem');
    expect(within(no).queryByRole('group', { name: 'Inside Reactor' })).toBeNull();
  });
});

describe('the PR of a run and a session', () => {
  /**
   * @req FR:reactor/sweep-driver/monitor.table.detail
   */
  it('shows the repo by its friendly name linked to GitHub, the PR that opens in Reactor, the title, the literal command, and what it ran with', async () => {
    const user = userEvent.setup();
    const done = run('done-1', { status: 'done', endedAt: at(60_000), repo: 'acme/api', number: 54, title: 'Fix the login redirect', command: 'catalyst run sweep acme/api#54 --yes', ranWith: 'Claude Code 2.1 (sdk)' } as Partial<Run>);
    const d = await open(drive(view(), [done]), 'history');
    const hist = await screen.findByRole('list', { name: 'History' }, SLOW);
    await user.click(within(hist).getByText('Sweep on api#54'));
    const fly = await screen.findByRole('dialog', { name: 'Sweep on api#54' }, SLOW);
    const facts = Object.fromEntries([...fly.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]));
    expect(facts).toMatchObject({ Repo: 'api', PR: 'api 54', Title: 'Fix the login redirect', Command: 'catalyst run sweep acme/api#54 --yes', 'Ran with': 'Claude Code 2.1 (sdk)' });
    await user.click(within(fly).getByRole('link', { name: 'api' }));
    expect(d.r.h.open).toHaveBeenLastCalledWith('https://github.com/acme/api', { external: true });
    expect(within(fly).getByRole('button', { name: 'Copy details' })).toBeTruthy();
    expect(within(fly).getByRole('button', { name: 'Open api 54 on GitHub' })).toBeTruthy();
    await user.click(within(fly).getByRole('link', { name: / 54$/ }));
    expect(d.r.h.open).toHaveBeenLastCalledWith('https://github.com/acme/api/pull/54');
  });

  /** @req FR:reactor/sweep-driver/monitor.table.detail */
  it('falls back to the PR of the run key and the board title when the host does not give them', async () => {
    const user = userEvent.setup();
    const done = run('done-2', { status: 'done', endedAt: at(60_000), key: 'acme/app#1' });
    await open(drive(view(), [done]), 'history');
    await user.click(within(await screen.findByRole('list', { name: 'History' }, SLOW)).getByText('Sweep on app#1'));
    const fly = await screen.findByRole('dialog', { name: 'Sweep on app#1' }, SLOW);
    const facts = Object.fromEntries([...fly.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]));
    expect(facts).toMatchObject({ Repo: 'app', PR: 'app 1', Title: 'Title 1', 'Ran with': 'sdk' });
    expect(facts.Command).toBe('/catalyst:pr-sweep 1');
  });

  /** @req FR:reactor/sweep-driver/monitor.procs.detail */
  it('shows the repo, PR, and title of a session, and its literal command as Started from', async () => {
    const user = userEvent.setup();
    const ses = SESSIONS.map((x) => (x.id === 'run-1' ? { ...x, repo: 'acme/api', number: 54, title: 'Fix the login redirect', command: 'claude -p "sweep acme/api#54"' } : x));
    await open(drive(view({ sessions: ses })), 'activity');
    await user.click(within(await section((await screen.findByRole('main', { name: 'Monitoring' })), 'Sessions')).getByText('Reactor run'));
    const fly = await screen.findByRole('dialog', { name: 'Sweep on api#54' }, SLOW);
    const facts = Object.fromEntries([...fly.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]));
    expect(facts).toMatchObject({ Repo: 'api', PR: 'api 54', Title: 'Fix the login redirect', 'Started from': 'claude -p "sweep acme/api#54"' });
  });
});

describe('a pinned details flyout', () => {
  /** @req FR:reactor/sweep-driver/monitor.flyout.pin */
  it('sits beside the content on a wide region, keeps the rows clickable, shows each row clicked, and closes with Close', async () => {
    const user = userEvent.setup();
    const wide = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.classList?.contains('rx-flyroot') ? 1400 : 0; });
    try {
      const done = [run('a-1', { status: 'done', endedAt: at(60_000), key: 'acme/api#60' }), run('a-2', { status: 'done', endedAt: at(30_000), key: 'acme/api#61' })];
      await open(drive(view(), done), 'history');
      const hist = await screen.findByRole('list', { name: 'History' }, SLOW);
      await user.click(within(hist).getByText('Sweep on api#60'));
      const fly = await screen.findByRole('dialog', { name: 'Sweep on api#60' }, SLOW);
      expect(fly).not.toHaveAttribute('aria-modal', 'true');
      expect(fly.closest('.rx-flyl')).toHaveAttribute('data-pinned', 'true');
      expect(screen.queryByTestId('flyout-scrim')).toBeNull();
      await user.click(within(hist).getByText('Sweep on api#61'));
      expect(await screen.findByRole('dialog', { name: 'Sweep on api#61' }, SLOW)).toBeTruthy();
      await user.click(within(screen.getByRole('dialog', { name: 'Sweep on api#61' })).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    } finally { wide.mockRestore(); }
  });

  /** @req FR:reactor/sweep-driver/monitor.flyout.pin */
  it('shows the overlay flyout with its scrim on a narrow region', async () => {
    const user = userEvent.setup();
    await open(drive(view(), [run('a-1', { status: 'done', endedAt: at(60_000) })]), 'history');
    await user.click(within(await screen.findByRole('list', { name: 'History' }, SLOW)).getByText('Sweep on api#54'));
    const fly = await screen.findByRole('dialog', { name: 'Sweep on api#54' }, SLOW);
    expect(fly).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByTestId('flyout-scrim')).toBeTruthy();
  });
});

describe('Report a bug in an error flyout', () => {
  /** @req FR:reactor/board-page/error.report */
  it('opens the feedback form for a Catalyst bug with the error filled in and no personal details', async () => {
    const user = userEvent.setup();
    const bad = run('bad-1', { status: 'failed', endedAt: at(30_000), error: 'Crashed at /Users/jane/app for jane@example.com' });
    const d = drive(view(), [bad]);
    (d.host as Record<string, unknown>).createIssue = vi.fn(async () => ({ number: 1, url: 'https://x' }));
    const anonymize = vi.fn(async (text: string) => text.replace('/Users/jane', '~'));
    (d.host as Record<string, unknown>).anonymize = anonymize;
    const { main } = await open(d, 'history');
    const hist = await within(main).findByRole('list', { name: 'History' }, SLOW);
    await user.click(within(hist).getAllByRole('button')[0]!);
    const fly = await screen.findByRole('dialog', {}, SLOW);
    await user.click(within(fly).getByRole('button', { name: 'Report a bug' }));
    const form = await screen.findByRole('dialog', { name: 'Send feedback' }, SLOW).catch(() => screen.findByRole('dialog', { hidden: true }));
    expect(form.textContent).toContain('Catalyst');
    const actual = within(form).getAllByRole('textbox').map((x) => (x as HTMLTextAreaElement).value).join('|');
    expect(anonymize).toHaveBeenCalledWith('Crashed at /Users/jane/app for jane@example.com');
    expect(actual).toContain('Crashed at ~/app for [email]');
    expect(actual).not.toContain('jane');
  });
});

describe('monitoring GitHub and storage', () => {
  const github = { lastHour: { requests: 412, notModified: 130, graphql: 58 }, hours: Array.from({ length: 24 }, (_, i) => i * 10), quota: [{ resource: 'core', used: 1200, limit: 5000, resetAt: at(-1_800_000) }, { resource: 'graphql', used: 4800, limit: 5000, resetAt: at(-600_000) }] };
  /** @req FR:reactor/sweep-driver/monitor.github.card */
  it('shows the GitHub requests of the last hour with the cached and GraphQL counts, a 24 hour line, and the quota of each resource', async () => {
    const { main } = await open(drive(view({ github } as never)), 'github');
    const sec = await section(main, 'GitHub');
    const m = within(sec).getByRole('meter', { name: 'GitHub requests' });
    expect(m).toHaveTextContent('412');
    expect(m).toHaveTextContent('130 unchanged · 58 GraphQL');
    expect(m.querySelector('polyline')?.getAttribute('points')?.split(' ')).toHaveLength(24);
    const core = within(sec).getByRole('meter', { name: 'core' });
    expect(core).toHaveTextContent('1,200 / 5,000');
    expect(core).toHaveAttribute('data-tone', 'ok');
    expect(within(sec).getByRole('meter', { name: 'graphql' })).toHaveAttribute('data-tone', 'warn');
  });
  /** @req FR:reactor/sweep-driver/monitor.storage */
  it.each([[8000, 'ok'], [19000, 'warn'], [21000, 'over']] as const)('shows the working folders (%s MB) against the limit with the %s tone', async (mb, tone) => {
    const { main } = await open(drive(view({ workspace: { root: '~/w', worktrees: 2, branches: 5, diskMB: mb + 500, worktreeMB: mb, limitGB: 20 } } as never)), 'activity');
    const sec = await section(main, 'Activity');
    const m = within(sec).getByRole('meter', { name: 'Reactor working folders' });
    expect(m).toHaveAttribute('data-tone', tone);
    expect(m).toHaveTextContent('/ 20.0 GB');
  });
  /** @req FR:reactor/sweep-driver/monitor.github.card */
  it('names each quota card by its label and says when it resets in minutes or seconds', async () => {
    const q = [{ resource: 'core', label: 'REST', used: 10, limit: 5000, resetAt: new Date(NOW + 12 * 60_000).toISOString() }, { resource: 'search', label: 'Search', used: 1, limit: 30, resetAt: new Date(NOW + 40_000).toISOString() }];
    const { main } = await open(drive(view({ github: { ...github, quota: q } } as never)), 'github');
    const sec = await section(main, 'GitHub');
    expect(within(sec).getByRole('meter', { name: 'REST' })).toHaveTextContent('Resets in 12 min');
    expect(within(sec).getByRole('meter', { name: 'Search' })).toHaveTextContent('Resets in 40 sec');
  });
  /** @req FR:reactor/sweep-driver/monitor.storage */
  it('shows the system storage against its total on the System tab', async () => {
    const { main } = await open(drive(view({ workspace: { root: '~/w', worktrees: 2, branches: 5, diskMB: 500, volume: { usedMB: 200_000, totalMB: 500_000 } } } as never)), 'system');
    const m = within(await section(main, 'System')).getByRole('meter', { name: 'Disk used' });
    expect(m).toHaveTextContent('/ ');
  });
  /** @req FR:reactor/sweep-driver/monitor.github.card */
  it('shows no section when the host sends neither', async () => {
    const { main } = await open(drive(view()), 'activity');
    await within(main).findByRole('tab', { name: 'GitHub' });
    expect(within(main).queryByRole('meter', { name: 'GitHub requests' })).toBeNull();
  });
});

describe('Chat', () => {
  /** @req FR:reactor/board-page/act.chat @req FR:reactor/chat/open.entry */
  it('shows Chat when the host has a chat, and opens the chat panel for that PR', async () => {
    const user = userEvent.setup();
    const chat = { open: vi.fn(async () => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#1', prNumber: 1, repo: 'acme/app', state: 'idle', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: false, presence: 'available' })), close: vi.fn(async () => undefined), stream: vi.fn(() => () => undefined), send: vi.fn(), interrupt: vi.fn(), settings: vi.fn() };
    const d = drive(view(), []);
    history.replaceState(null, '', '#/');
    const r = rig([mk(1, 'review')], {}, {}, { ...d.host, chat, setAction: vi.fn(async () => undefined) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click((await screen.findAllByRole('button', { name: 'Action' }))[0]!);
    await user.click(await screen.findByRole('menuitem', { name: 'Chat' }));
    expect(chat.open).toHaveBeenCalledWith('acme/app', 1);
    // The chat is a tab of the pane, not a dialog over the list. @req FR:reactor/chat/tab.pane
    expect(await screen.findByRole('region', { name: /^Chat on / })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Chat' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('button', { name: 'Action' }).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Close chat' }));
    expect(screen.queryByRole('region', { name: /^Chat on / })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Chat' })).toBeNull();
  });
  /** @req FR:reactor/chat/tori.panel @req FR:reactor/chat/tori.agent */
  it('opens Chat with Tori in a panel of its own, with no PR and Chat split', async () => {
    const user = userEvent.setup();
    const chat = { open: vi.fn(), openReactor: vi.fn(async () => ({ chatId: 'rx', kind: 'reactor', title: 'Tori', repo: '', state: 'idle', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: false, presence: 'offline' })), close: vi.fn(async () => undefined), stream: vi.fn(() => () => undefined), send: vi.fn(), interrupt: vi.fn(), settings: vi.fn() };
    const d = drive(view(), []);
    history.replaceState(null, '', '#/');
    const r = rig([mk(1, 'review')], {}, {}, { ...d.host, chat, setAction: vi.fn(async () => undefined) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const tile = screen.queryByRole('button', { name: 'Chat' });
    if (tile) await user.click(tile);
    else { await user.click(screen.getByRole('button', { name: /Tools|Menu|More/ })); await user.click(await screen.findByRole('menuitem', { name: 'Chat' })); }
    const panel = await screen.findByTestId('tori-panel');
    expect(await within(panel).findByRole('region', { name: 'Tori' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Chat' })).toBeNull();
    expect(chat.open).not.toHaveBeenCalled();
    await user.click(within(panel).getByRole('button', { name: 'Close chat' }));
    expect(screen.queryByTestId('tori-panel')).toBeNull();
  });
  /** @req FR:reactor/releases/attention.badge @req FR:reactor/releases/attention.badge.level @req FR:reactor/releases/attention.badge.one */
  it('counts the unread agent messages and Tori\'s in one badge on the Chat icon, in the accent when any needs the owner, and clears hers when she opens', async () => {
    const user = userEvent.setup();
    const status = { fixing: false, copy: '', offers: [], budget: { max: 4, used: 0, left: 4, day: { max: 20, used: 0 } }, unread: 3 };
    const tori = { status: vi.fn(async () => status), activity: vi.fn(async () => []), fix: vi.fn(), offer: vi.fn(), startAuto: vi.fn(), read: vi.fn(async () => undefined) };
    const agents = { list: vi.fn(async () => []), open: vi.fn(), unread: vi.fn(async () => ({ count: 2, needsYou: 1 })), read: vi.fn() };
    const chat = { open: vi.fn(), openReactor: vi.fn(async () => ({ chatId: 'rx', kind: 'reactor', title: 'Tori', repo: '', state: 'idle', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: false, presence: 'available' })), attach: vi.fn(), desktop: vi.fn(), send: vi.fn(), interrupt: vi.fn(), settings: vi.fn(), close: vi.fn(async () => undefined), reset: vi.fn(async () => undefined), stream: vi.fn(() => () => undefined), presence: vi.fn(), tori, agents };
    const d = drive(view(), []);
    history.replaceState(null, '', '#/');
    const r = rig([mk(1, 'review')], {}, {}, { ...d.host, chat, setAction: vi.fn(async () => undefined) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const badge = await screen.findByTestId('chat-unread');
    expect(badge).toHaveTextContent('5');
    expect(badge).toHaveAttribute('data-level', 'needs-you');
    const tile = railChat();
    expect(tile).toHaveAccessibleName('Chat 5 unread');
    expect(nameOf(tile).startsWith(tile.querySelector('.rx-tl')!.textContent!)).toBe(true);
    agents.unread.mockResolvedValue({ count: 2, needsYou: 0 });
    await user.click(tile);
    await waitFor(() => expect(tori.read).toHaveBeenCalled());
    status.unread = 0;
    await user.click(screen.getByRole('button', { name: 'Close chat' }));
    await waitFor(() => expect(screen.getByTestId('chat-unread')).toHaveAttribute('data-level', 'fyi'));
    expect(screen.getByTestId('chat-unread')).toHaveTextContent('2');
  });
  /** @req FR:reactor/chat/tab.web */
  it('opens the PR chat in the panel from the chat address, where a web shell has no pane', async () => {
    const chat = { open: vi.fn(async () => ({ chatId: 'c1', kind: 'pr', title: 'acme/app 1', repo: 'acme/app', state: 'idle', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: false, presence: 'available' })), openReactor: vi.fn(), attach: vi.fn(), desktop: vi.fn(), send: vi.fn(), interrupt: vi.fn(), settings: vi.fn(), close: vi.fn(async () => undefined), reset: vi.fn(async () => undefined), stream: vi.fn(() => () => undefined), presence: vi.fn() };
    const d = drive(view(), []);
    history.replaceState(null, '', '/?chat=acme%2Fapp%231#/');
    const r = rig([mk(1, 'review')], {}, {}, { ...d.host, chat, setAction: vi.fn(async () => undefined) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await waitFor(() => expect(chat.open).toHaveBeenCalled());
    expect(await screen.findByTestId('tori-panel')).toBeInTheDocument();
    history.replaceState(null, '', '/#/');
  });
  /** @req FR:reactor/chat/composer.slash.keys */
  it('closes the command list on Esc and keeps Tori open', async () => {
    const user = userEvent.setup();
    const chat = { open: vi.fn(), openReactor: vi.fn(async () => ({ chatId: 'rx', kind: 'reactor', title: 'Tori', repo: '', state: 'idle', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: false, presence: 'available' })), attach: vi.fn(), desktop: vi.fn(), send: vi.fn(), interrupt: vi.fn(), settings: vi.fn(), close: vi.fn(async () => undefined), reset: vi.fn(async () => undefined), stream: vi.fn(() => () => undefined), presence: vi.fn() };
    const d = drive(view(), []);
    history.replaceState(null, '', '#/');
    const r = rig([mk(1, 'review')], {}, {}, { ...d.host, chat, setAction: vi.fn(async () => undefined) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(screen.getByRole('button', { name: 'Chat', pressed: false }));
    const box = await screen.findByRole('textbox', { name: 'Message' });
    await waitFor(() => expect(box).toBeEnabled());
    await user.type(box, '/');
    expect(await screen.findByRole('listbox', { name: 'Commands' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByTestId('tori-panel')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('tori-panel')).toBeNull();
    // @req FR:reactor/chat/a11y.focus
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-chat-toggle]')));
  });
  /** @req FR:reactor/chat/tori.dock */
  it('mounts Tori in the shell, outside the board, so Settings and Monitoring cannot hide her', async () => {
    const user = userEvent.setup();
    const shell = document.body.appendChild(document.createElement('div'));
    shell.className = 'rx-shell';
    const chat = { open: vi.fn(), openReactor: vi.fn(async () => ({ chatId: 'rx', kind: 'reactor', title: 'Tori', repo: '', state: 'idle', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: false, presence: 'offline' })), close: vi.fn(async () => undefined), stream: vi.fn(() => () => undefined), send: vi.fn(), interrupt: vi.fn(), settings: vi.fn() };
    const d = drive(view(), []);
    history.replaceState(null, '', '#/');
    const r = rig([mk(1, 'review')], {}, {}, { ...d.host, chat, setAction: vi.fn(async () => undefined) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(screen.getByRole('button', { name: 'Chat', pressed: false }));
    const panel = await screen.findByTestId('tori-panel');
    expect(panel.parentElement).toBe(shell);
    expect(panel.closest('.rx-page')).toBeNull();
    shell.remove();
  });
  /** @req FR:reactor/chat/tori.dismiss */
  it('closes a floating Tori on a press outside her, but not on her own toggle, inside her, or while docked', async () => {
    const user = userEvent.setup();
    localStorage.removeItem('rx-tori-dock');
    const chat = { open: vi.fn(), openReactor: vi.fn(async () => ({ chatId: 'rx', kind: 'reactor', title: 'Tori', repo: '', state: 'idle', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: false, presence: 'offline' })), close: vi.fn(async () => undefined), stream: vi.fn(() => () => undefined), send: vi.fn(), interrupt: vi.fn(), settings: vi.fn() };
    const d = drive(view(), []);
    history.replaceState(null, '', '#/');
    const r = rig([mk(1, 'review')], {}, {}, { ...d.host, chat, setAction: vi.fn(async () => undefined) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click(screen.getByRole('button', { name: 'Chat', pressed: false }));
    const panel = await screen.findByTestId('tori-panel');
    fireEvent.pointerDown(within(panel).getByRole('button', { name: 'Close chat' }));
    expect(screen.getByTestId('tori-panel')).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Chat', pressed: true }));
    expect(screen.getByTestId('tori-panel')).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByTestId('tori-panel')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Chat', pressed: false }));
    await user.click(await screen.findByRole('button', { name: 'Dock beside the list' }));
    fireEvent.pointerDown(document.body);
    expect(screen.getByTestId('tori-panel')).toBeInTheDocument();
    localStorage.removeItem('rx-tori-dock');
  });
  /** @req FR:reactor/chat/tori.toggle @req FR:reactor/chat/tori.dock @req FR:reactor/chat/tori.icon */
  it('toggles Tori with her button and Esc, docks her from her header, and keeps her under the nav fly-outs', async () => {
    const user = userEvent.setup();
    localStorage.removeItem('rx-tori-dock');
    const chat = { open: vi.fn(), openReactor: vi.fn(async () => ({ chatId: 'rx', kind: 'reactor', title: 'Tori', repo: '', state: 'idle', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: false, presence: 'offline' })), close: vi.fn(async () => undefined), stream: vi.fn(() => () => undefined), send: vi.fn(), interrupt: vi.fn(), reset: vi.fn(), settings: vi.fn() };
    const d = drive(view(), []);
    history.replaceState(null, '', '#/');
    const r = rig([mk(1, 'review')], {}, {}, { ...d.host, chat, setAction: vi.fn(async () => undefined) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    const tile = screen.queryByRole('button', { name: 'Chat', pressed: false });
    if (!tile) throw new Error('no Chat button');
    await user.click(tile);
    expect(await screen.findByTestId('tori-panel')).not.toHaveAttribute('data-docked');
    expect(screen.getByRole('button', { name: 'Chat', pressed: true })).toBeInTheDocument();
    expect(document.querySelector('[data-tile] [data-testid=chat-icon]')).not.toBeNull();
    expect(document.querySelector('[data-tile] [data-testid=tori-icon]')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Dock beside the list' }));
    expect(screen.getByTestId('tori-panel')).toHaveAttribute('data-docked');
    expect(document.documentElement).toHaveAttribute('data-tori-docked');
    expect(localStorage.getItem('rx-tori-dock')).toBe('1');
    await user.click(screen.getByRole('button', { name: 'Chat', pressed: true }));
    expect(screen.queryByTestId('tori-panel')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Chat', pressed: false }));
    await screen.findByTestId('tori-panel');
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('tori-panel')).toBeNull();
    const chatCss = readFileSync('src/chat.css', 'utf8');
    const z = Number(/\.rx-tori \{[^}]*z-index: (\d+)/.exec(chatCss)?.[1]);
    const railZ = Number(/\.rx-rail \{[^}]*z-index: (\d+)/.exec(readFileSync('src/page.css', 'utf8'))?.[1]);
    expect(z).toBeLessThan(railZ);
    localStorage.removeItem('rx-tori-dock');
  });
  /** @req FR:reactor/board-page/act.chat */
  it('hides Chat when the host has no chat', async () => {
    const user = userEvent.setup();
    const d = drive(view(), []);
    history.replaceState(null, '', '#/');
    const r = rig([mk(1, 'review')], {}, {}, { ...d.host, setAction: vi.fn(async () => undefined) } as never);
    render(<QueuePage host={r.h} now={() => NOW} />);
    await ready();
    await user.click((await screen.findAllByRole('button', { name: 'Action' }))[0]!);
    await screen.findByRole('menu');
    expect(screen.queryByRole('menuitem', { name: 'Chat' })).toBeNull();
  });
});

describe('System lists', () => {
  const css = readFileSync('src/monitor.css', 'utf8');
  /** @req FR:reactor/sweep-driver/monitor.system */
  it('styles the Reactor row on the System tab with the brand accent, as the old flyout did', () => {
    for (const rule of [
      /:is\(\.rx-topfly, \.rx-sysl\) \.rx-urow\[data-reactor\] \{[^}]*border-inline-start-color: var\(--gen-color-brand-50\)/,
      /:is\(\.rx-topfly, \.rx-sysl\) \.rx-urow\[data-reactor\] \.rx-urow-n \{[^}]*color: var\(--gen-color-brand-50\)/,
      /:is\(\.rx-topfly, \.rx-sysl\) \.rx-urow\[data-reactor\] \.rx-ubar-f \{[^}]*background: var\(--gen-color-brand-50\)/,
      /\.rx-sysl \.rx-urow\.rx-umore \{[^}]*height: 56px/,
    ]) expect(css).toMatch(rule);
    expect(css).toMatch(/\.rx-sysl \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)[^}]*gap: var\(--gen-space-xxl/);
  });
  /** @req FR:reactor/sweep-driver/monitor.system */
  it('always shows the Reactor row, with a dash when Reactor is in no list, and every row has one class', async () => {
    const many = Array.from({ length: 10 }, (_, i) => c(`App ${i + 1}`, 1000 - i * 10));
    const { main } = await open(drive(view(), [run('run-1')], usage(many)), 'system');
    const mem = await within(main).findByRole('region', { name: 'Top memory users' });
    const rows = await within(mem).findAllByRole('listitem');
    expect(rows).toHaveLength(7);
    const last = rows.at(-1)!;
    expect(last).toHaveAttribute('data-reactor', 'true');
    expect(last.textContent).toContain('﹘');
    expect(rows.every((li) => li.classList.contains('rx-urow'))).toBe(true);
  });
  /** @req FR:reactor/sweep-driver/monitor.tabs */
  it('puts every KPI of a section on one line, and wraps only when the window is narrow', () => {
    expect(css).toMatch(/\.rx-mres \{[^}]*repeat\(auto-fit, minmax\(160px, 1fr\)\)/);
  });
  /** @req FR:reactor/sweep-driver/monitor.storage */
  it('shows the Storage KPI in Activity and System, with a dash when the host sends none', async () => {
    const { main } = await open(drive(view()), 'overview');
    expect(within(await section(main, 'Activity')).getByRole('meter', { name: 'Reactor working folders' })).toHaveTextContent('–');
    expect(within(await section(main, 'System')).getByRole('meter', { name: 'Disk used' })).toHaveTextContent('–');
  });
});

describe('History of a stale WIP label', () => {
  /** @req FR:reactor/sweep-driver/monitor.table.step.wip */
  it('shows the removal of a stale WIP label in plain words with an icon, when the host sends no text', async () => {
    const notes = [{ at: at(30_000), key: 'acme/app#3', kind: 'action' as const, text: '', action: 'wip', outcome: 'done' as const, repo: 'acme/app', number: 3, title: 'Add search' }];
    const { main } = await open(drive(view({ notes }), []), 'history');
    const hist = await within(main).findByRole('list', { name: 'History' }, SLOW);
    const row = hist.querySelector('li[data-kind=step]')!;
    expect(row.textContent).toContain('Removed stale WIP label');
    expect(row.querySelector('.rx-hico svg')).not.toBeNull();
  });
});
describe('unique group names', () => {
  /** @req FR:reactor/board-page/groups.names.unique */
  it('gives every group and subgroup its own title', () => {
    const ids = Object.keys(S).filter((k) => k.startsWith('group_'));
    const titles = ids.map((k) => (S as Record<string, string>)[k]!.replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, ''));
    expect(titles.filter((x, i) => titles.indexOf(x) !== i)).toEqual([]);
  });
});

// @req FR:reactor/sweep-driver/status.banner.target
describe('the Open storage action of the Monitoring banner', () => {
  const full = () => drive(view({ workspace: { root: '~/.xe/reactor/worktrees', worktrees: 2, branches: 5, diskMB: 640, volume: { usedMB: 95, totalMB: 100 } } } as never));
  it('hides at the System tab, where the disk tile already shows', async () => {
    const { main } = await open(full(), 'system');
    expect(await within(main).findByText('Disk almost full.')).toBeInTheDocument();
    expect(within(main).queryByRole('button', { name: 'Open storage' })).toBeNull();
  });
  it('switches to the System tab and lights the disk tile for 2 seconds from another tab', async () => {
    const user = userEvent.setup();
    const { main } = await open(full(), 'activity');
    await user.click(await within(main).findByRole('button', { name: 'Open storage' }));
    expect(await within(main).findByRole('tab', { name: 'System', selected: true })).toBeInTheDocument();
    const tile = main.querySelector('[data-tile="system-disk"]') as HTMLElement;
    expect(tile.getAttribute('data-hl')).toBe('on');
    await waitFor(() => expect(tile.getAttribute('data-hl')).toBe('off'), { timeout: 4000 });
    expect(within(main).queryByRole('button', { name: 'Open storage' })).toBeNull();
  });
  it('offers Show Reactor folder only when the host can show a folder', async () => {
    const { main } = await open(full(), 'activity');
    expect(within(main).queryByRole('button', { name: 'Show Reactor folder' })).toBeNull();
  });
});

// @req FR:reactor/board-page/look.a11y
describe('the a11y of Monitoring', () => {
  it('names every control, in every tab', async () => {
    const user = userEvent.setup();
    const { main } = await open();
    expect(named()).toEqual([]);
    for (const tab of within(main).queryAllByRole('tab')) { await user.click(tab); expect(named()).toEqual([]); }
  });
});
