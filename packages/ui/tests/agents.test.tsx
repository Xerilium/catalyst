import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView, type CatalystView, type ManagerView, type PolicyView, type QueueHost } from '../src';

const START: Record<string, string> = { 'queue.owners': 'acme' };

function rig(values: Record<string, string> = START, extra: Record<string, unknown> = {}) {
  let cur = { ...values };
  const puts: Record<string, string>[] = [];
  const h = {
    queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [], repos: [{ repo: 'acme/app', collection: 'acme' }, { repo: 'acme/web', collection: 'acme' }, { repo: 'acme/lib', collection: 'acme' }] }) as never),
    subscribe: vi.fn(() => () => undefined),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    policy: vi.fn(async (next?: Record<string, string>): Promise<PolicyView> => { if (next) { puts.push(next); cur = { ...cur, ...next }; } return { file: '/x', values: { ...cur }, repos: [] }; }),
    searchRepos: vi.fn(async () => []),
    ...extra,
  } satisfies QueueHost & Record<string, unknown>;
  return { h, puts };
}
const show = async (r: ReturnType<typeof rig>) => { render(<SettingsView host={r.h} onDone={vi.fn()} />); await screen.findByRole('heading', { level: 2, name: 'Settings' }); };
const cat = (over: Partial<CatalystView> = {}): CatalystView => ({ current: '0.4.2-dev', repos: { 'acme/app': { catalyst: true, version: '0.4.1' }, 'acme/web': { catalyst: false }, 'acme/lib': { catalyst: true, version: '0.4.2' } }, ...over });
const mgr = (over: Partial<ManagerView> = {}): ManagerView => ({ status: 'not-found', folder: '/data/sweep-manager', defaultFolder: '/data/sweep-manager', maxWorkers: 3, ...over });

beforeEach(() => localStorage.clear());

describe('agent commands per repo', () => {
  /**
   * @req FR:reactor/board-page/settings.commands.repos
   * @req FR:reactor/board-page/settings.commands.fallback
   * @req FR:reactor/board-page/settings.commands.hint
   */
  it('lists only the repos that are not Catalyst repos, with Sweep, Review, and Update fields that show the fallback', async () => {
    await show(rig(START, { catalyst: async () => cat() }));
    const group = await screen.findByRole('group', { name: 'acme/web' });
    expect(screen.queryByRole('group', { name: 'acme/app' })).toBeNull();
    expect(within(group).getAllByRole('textbox').map((x) => x.getAttribute('aria-label'))).toEqual(['Sweep, acme/web', 'Review, acme/web', 'Update, acme/web']);
    expect(within(group).getByRole('textbox', { name: 'Sweep, acme/web' })).toHaveAttribute('placeholder', 'Update on your PRs, Review on the PRs of others');
    expect(within(group).getByRole('textbox', { name: 'Review, acme/web' })).toHaveAttribute('placeholder', '/pr-review {pr} autonomous, escalate anything that changes UX/API or product quality');
    expect(within(group).getByRole('textbox', { name: 'Update, acme/web' }).getAttribute('placeholder')).toContain('best interest of acme/web users');
    expect(screen.getByText(/A field left empty runs the command shown in it/)).toBeInTheDocument();
    expect(screen.queryByText(/Catalyst repo\b.*Review/)).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.commands.repos */
  it('saves one repo command as JSON text in queue.repo-commands, and keeps the others', async () => {
    const user = userEvent.setup();
    const r = rig({ ...START, 'queue.repo-commands': JSON.stringify({ 'acme/web': { sweep: '/old' } }) }, { catalyst: async () => cat() });
    await show(r);
    const group = await screen.findByRole('group', { name: 'acme/web' });
    expect(within(group).getByRole('textbox', { name: 'Sweep, acme/web' })).toHaveValue('/old');
    await user.type(within(group).getByRole('textbox', { name: 'Review, acme/web' }), '/my-review {{pr}');
    await user.tab();
    await waitFor(() => expect(JSON.parse(r.puts.at(-1)!['queue.repo-commands']!)).toEqual({ 'acme/web': { sweep: '/old', review: '/my-review {pr}' } }));
  });
  /** @req FR:reactor/board-page/settings.commands.none */
  it('says so with no table when every repo is a Catalyst repo', async () => {
    await show(rig(START, { catalyst: async () => cat({ repos: { 'acme/app': { catalyst: true, version: '0.4.2' } } }) }));
    expect(await screen.findByText('Every repo the board reads is a Catalyst repo, so no command is needed.')).toBeInTheDocument();
    expect(screen.queryAllByRole('group').filter((g) => /acme\//.test(g.getAttribute('aria-label') ?? ''))).toHaveLength(0);
  });
});

describe('Catalyst versions', () => {
  /**
   * @req FR:reactor/board-page/settings.catalyst
   * @req FR:reactor/board-page/settings.catalyst.reactor
   */
  it('calls out each Catalyst repo that is not on the current version, and a newer Reactor release', async () => {
    await show(rig(START, { catalyst: async () => cat({ reactor: { latest: '0.5.0', url: 'https://example.test/r' } }) }));
    expect(await screen.findByText('1 of 2 Catalyst repos are not on 0.4.2-dev.')).toBeInTheDocument();
    const row = screen.getByText('acme/app', { selector: '.rx-grow' }).closest('.rx-srow')!;
    expect(row).toHaveTextContent('0.4.1, behind 0.4.2-dev');
    expect(screen.queryByText('acme/lib', { selector: '.rx-grow' })).toBeNull();
    expect(screen.getByText('Reactor 0.5.0 is available. Reactor offers the download when it starts.')).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.catalyst.quiet */
  it('says one quiet line when none is behind, and shows no alert for an unknown version', async () => {
    await show(rig(START, { catalyst: async () => cat({ repos: { 'acme/app': { catalyst: true }, 'acme/lib': { catalyst: true, version: '0.4.2' } } }) }));
    expect(await screen.findByText('All Catalyst repos are on 0.4.2-dev.')).toBeInTheDocument();
    expect(screen.getByText('1 Catalyst repos show no version.')).toBeInTheDocument();
    expect(screen.queryByText(/behind/)).toBeNull();
  });
});

describe('Sweep Manager card', () => {
  /** @req FR:reactor/board-page/settings.manager */
  it('shows the status, the working folder, and the most workers', async () => {
    await show(rig(START, { manager: async () => mgr({ status: 'running', session: 'abcdef123456', maxWorkers: 4 }), pickFolder: async () => null }));
    expect(await screen.findByText('Running')).toBeInTheDocument();
    expect(screen.getByText(/Session abcdef12/)).toBeInTheDocument();
    expect(screen.getByText('/data/sweep-manager')).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Most workers at once' })).toHaveValue(4);
    expect(screen.getByRole('button', { name: 'Start Sweep Manager' })).toBeDisabled();
  });
  /**
   * @req FR:reactor/board-page/settings.manager.start
   */
  it('asks the owner before it starts, and starts nothing when the owner cancels', async () => {
    const user = userEvent.setup();
    const startManager = vi.fn(async () => mgr({ status: 'running', pinned: 'new-id', session: 'new-id' }));
    const confirm = vi.fn(async () => false);
    await show(rig(START, { manager: async () => mgr(), startManager, confirm }));
    const go = await screen.findByRole('button', { name: 'Start Sweep Manager' });
    await waitFor(() => expect(go).toBeEnabled());
    expect(startManager).not.toHaveBeenCalled();
    await user.click(go);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ message: 'Start the Sweep Manager?', detail: expect.stringContaining('/data/sweep-manager') }));
    expect(startManager).not.toHaveBeenCalled();
    confirm.mockResolvedValueOnce(true);
    await user.click(go);
    await waitFor(() => expect(startManager).toHaveBeenCalledOnce());
    expect(await screen.findByText('Running')).toBeInTheDocument();
  });
  it('shows why a start failed', async () => {
    const user = userEvent.setup();
    await show(rig(START, { manager: async () => mgr(), startManager: async () => { throw new Error('Claude Code is not installed.'); }, confirm: async () => true }));
    await user.click(await screen.findByRole('button', { name: 'Start Sweep Manager' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Claude Code is not installed.');
  });
  /** @req FR:reactor/board-page/settings.manager.folder */
  it('picks a folder with the shell picker, saves it, and offers the default back', async () => {
    const user = userEvent.setup();
    const r = rig(START, { manager: async () => mgr({ folder: '/mine', }), pickFolder: async () => '/picked', revealManager: vi.fn(async () => undefined) });
    await show(r);
    await user.click(await screen.findByRole('button', { name: 'Choose…' }));
    await waitFor(() => expect(r.puts.at(-1)).toEqual({ 'queue.agent.manager.repo': '/picked' }));
    await user.click(screen.getByRole('button', { name: 'Use default' }));
    await waitFor(() => expect(r.puts.at(-1)).toEqual({ 'queue.agent.manager.repo': '' }));
  });
  it('shows a path field in a browser, with no picker', async () => {
    const user = userEvent.setup();
    const r = rig(START, { manager: async () => mgr() });
    await show(r);
    const field = await screen.findByRole('textbox', { name: 'Working folder of the Sweep Manager' });
    expect(field).toHaveValue('/data/sweep-manager');
    expect(screen.queryByRole('button', { name: 'Choose…' })).toBeNull();
    await user.clear(field);
    await user.type(field, '/elsewhere');
    await user.tab();
    await waitFor(() => expect(r.puts.at(-1)).toEqual({ 'queue.agent.manager.repo': '/elsewhere' }));
  });
  /** @req FR:reactor/board-page/settings.manager.workers */
  it('saves the most workers as a whole number from 1 to 10', async () => {
    const user = userEvent.setup();
    const r = rig(START, { manager: async () => mgr() });
    await show(r);
    const n = await screen.findByRole('spinbutton', { name: 'Most workers at once' });
    await user.clear(n);
    await user.type(n, '99');
    await user.tab();
    await waitFor(() => expect(r.puts.at(-1)).toEqual({ 'queue.agent.maxWorkers': '10' }));
  });
});
