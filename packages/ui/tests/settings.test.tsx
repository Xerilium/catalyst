import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsPage, type PolicyView, type QueueHost } from '../src';
import { list, mk } from './rig';

const FILE = '/home/me/.catalyst/reactor.json';
const START: Record<string, string> = { 'queue.owners': 'acme,beta/lib', 'queue.emoji': 'acme/app=🧊' };

/** A host over an in-memory policy file, which answers like the policy route. */
function rig(values: Record<string, string> = START, extra: Partial<QueueHost> = {}) {
  let cur = { ...values };
  const puts: Record<string, string>[] = [];
  const repos = () => [{ repo: 'acme/app', project: 'Core', excluded: (cur['queue.exclude-repos'] ?? '').includes('acme/app') }, { repo: 'acme/web', project: 'Core', excluded: false }];
  const view = (): PolicyView => ({ file: FILE, values: { ...cur }, repos: repos() });
  const h = {
    queue: vi.fn(async () => list([mk(1, 'approval'), mk(2, 'review'), mk(3, 'paused', {}, { repo: 'acme/web' })], { repos: [{ repo: 'acme/app', project: 'Core' }, { repo: 'acme/web', project: 'Core' }] })),
    subscribe: vi.fn(() => () => undefined),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    policy: vi.fn(async (next?: Record<string, string>) => { if (next) { puts.push(next); cur = { ...cur, ...next }; } return view(); }),
    searchRepos: vi.fn(async (q: string) => [`gamma/${q}-one`, "acme/app"]),
    ...extra,
  } satisfies QueueHost;
  return { h, puts, get: () => cur };
}
const show = async (r = rig()) => { render(<SettingsPage host={r.h} />); await screen.findByRole('heading', { level: 1, name: 'Settings' }); await screen.findByText('acme/app'); return r; };
const rowOf = (repo: string) => screen.getByText(repo, { selector: '.rx-m' }).closest('.rx-rr') as HTMLElement;

beforeEach(() => localStorage.clear());
afterEach(() => { vi.useRealTimers(); });

describe('repositories', () => {
  /**
   * @req FR:reactor/board-page/settings.repos
   * @req FR:reactor/board-page/settings.path
   * @req FR:reactor/board-page/settings.@page
   */
  it('lists the known repos by owner, then the repos added by hand, and shows the policy file path', async () => {
    await show();
    const groups = screen.getAllByRole('group').filter((g) => g.querySelector('.rx-oh'));
    expect(groups.map((g) => g.querySelector('.rx-oh')!.firstChild!.textContent)).toEqual(['acme', 'Added individually']);
    expect(within(groups[0]!).getByText('acme/app')).toBeInTheDocument();
    expect(within(groups[0]!).getByText('2 open')).toBeInTheDocument();
    expect(within(groups[1]!).getByText('beta/lib')).toBeInTheDocument();
    expect(screen.getByText(FILE)).toBeInTheDocument();
  });
  /**
   * @req FR:reactor/board-page/settings.repos.search
   * @req FR:reactor/board-page/settings.repos.show
   */
  it('filters by name as the owner types, and by the views All, Included, Excluded, Focus, and Ignored', async () => {
    const user = userEvent.setup();
    await show(rig({ ...START, 'queue.exclude-repos': 'acme/web', 'queue.focus': 'acme/app', 'queue.ignore': 'beta/lib' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search repos' }), 'we');
    expect(screen.queryByText('acme/app', { selector: '.rx-m' })).toBeNull();
    expect(screen.getByText('acme/web', { selector: '.rx-m' })).toBeInTheDocument();
    await user.clear(screen.getByRole('searchbox', { name: 'Search repos' }));
    const view = async (name: string) => { await user.click(within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name })); return [...document.querySelectorAll('.rx-rr .rx-nm2 .rx-m:nth-child(2)')].map((e) => e.textContent); };
    expect(await view('Excluded')).toEqual(['acme/web']);
    expect(await view('Focus')).toEqual(['acme/app']);
    expect(await view('Ignored')).toEqual(['beta/lib']);
    expect(await view('Included')).toEqual(['acme/app', 'beta/lib']);
    expect((await view('All')).length).toBe(3);
  });
  /**
   * @req FR:reactor/board-page/settings.repos.include
   * @req FR:reactor/board-page/settings.live
   * @req FR:reactor/board-page/settings.live.toast
   */
  it('saves a repo that is switched off in queue.exclude-repos and says what changed', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf('acme/app')).getByRole('switch', { name: 'Include acme/app' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.exclude-repos': 'acme/app' });
    expect(await screen.findByText('Excluded app. 2 PRs left the board.')).toBeInTheDocument();
  });
  /**
   * @req FR:reactor/board-page/settings.live.toast
   * @req FR:reactor/board-page/settings.live.undo
   */
  it('keeps the line for 8 seconds, and Undo saves the whole earlier policy', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf('acme/web')).getByRole('button', { name: 'Focus' }));
    await user.click(within(rowOf('acme/app')).getByRole('switch', { name: 'Include acme/app' }));
    expect(screen.getByText('Excluded app. 2 PRs left the board.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(r.puts.at(-1)).toMatchObject({ 'queue.owners': 'acme,beta/lib', 'queue.emoji': 'acme/app=🧊', 'queue.focus': 'acme/web', 'queue.exclude-repos': '' });
    expect(r.get()['queue.exclude-repos']).toBe('');
    expect(await screen.findByText('Undone.')).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/settings.live.toast
  it('clears the status line after 8 seconds', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await show();
    await user.click(within(rowOf('acme/app')).getByRole('switch', { name: 'Include acme/app' }));
    expect(screen.getByText(/Excluded app/)).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(7900); });
    expect(screen.getByText(/Excluded app/)).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(screen.queryByText(/Excluded app/)).toBeNull();
  });
  /**
   * @req FR:reactor/board-page/settings.repos.focus
   * @req FR:reactor/board-page/settings.repos.ignore
   */
  it('saves Focus in queue.focus and Ignore in queue.ignore', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf('acme/app')).getByRole('button', { name: 'Focus' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.focus': 'acme/app' });
    await user.click(within(rowOf('acme/app')).getByRole('button', { name: 'Ignore' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.ignore': 'acme/app' });
    expect(within(rowOf('acme/app')).getByRole('button', { name: 'Focus' })).toHaveAttribute('aria-pressed', 'true');
  });
  /** @req FR:reactor/board-page/settings.repos.ignore.prs */
  it('lists an ignored PR apart from the repo rows, and stops ignoring it', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ ...START, 'queue.ignore': 'acme/web#918' }));
    const box = screen.getByRole('group', { name: 'Ignored PRs' });
    expect(document.querySelectorAll('.rx-nm2 b').length).toBe(3);
    expect(within(box).getByText('acme/web#918')).toBeInTheDocument();
    await user.click(within(box).getByRole('button', { name: 'Stop ignoring acme/web#918' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.ignore': '' });
  });
  /**
   * @req FR:reactor/board-page/settings.repos.remove
   * @req FR:reactor/board-page/settings.repos.remove.owner
   */
  it('enables Remove only for a repo added by hand, and says to exclude an owner repo', async () => {
    const user = userEvent.setup();
    const r = await show();
    const owned = within(rowOf('acme/app')).getByRole('button', { name: 'Remove acme/app' });
    expect(owned).toBeDisabled();
    expect(owned).toHaveAttribute('title', 'This repo comes from acme. Switch Include off to exclude it.');
    await user.click(within(rowOf('beta/lib')).getByRole('button', { name: 'Remove beta/lib' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.owners': 'acme' });
    expect(await screen.findByText('Removed lib.')).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/settings.repos.include
  it('shows the board preview chips of the included repos at once', async () => {
    const user = userEvent.setup();
    await show();
    const pv = screen.getByRole('group', { name: 'Board preview' });
    expect(within(pv).getByText(/app/)).toBeInTheDocument();
    await user.click(within(rowOf('acme/app')).getByRole('switch', { name: 'Include acme/app' }));
    await waitFor(() => expect(within(screen.getByRole('group', { name: 'Board preview' })).queryByText(/app/)).toBeNull());
  });
});

describe('icon picker', () => {
  const open = async (user: ReturnType<typeof userEvent.setup>, repo = 'acme/web') => { await user.click(within(rowOf(repo)).getByRole('button', { name: /^Icon for/ })); return screen.getByRole('dialog', { name: 'Choose an icon' }); };
  /**
   * @req FR:reactor/board-page/settings.repos.icon
   * @req FR:reactor/board-page/settings.repos.icon.paste
   */
  it('searches the icons, saves the pick in queue.emoji, and lists it under Recent next time', async () => {
    const user = userEvent.setup();
    const r = await show();
    let dlg = await open(user);
    await user.type(within(dlg).getByRole('searchbox', { name: 'Search icons' }), 'rocket');
    await user.click(within(dlg).getByRole('button', { name: '🚀' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.emoji': 'acme/app=🧊;acme/web=🚀' });
    expect(screen.queryByRole('dialog', { name: 'Choose an icon' })).toBeNull();
    dlg = await open(user, 'acme/app');
    expect(within(within(dlg).getByRole('group', { name: 'Recent' })).getByRole('button', { name: '🚀' })).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/settings.repos.icon.paste
  it('takes any pasted emoji', async () => {
    const user = userEvent.setup();
    const r = await show();
    const dlg = await open(user);
    await user.click(within(dlg).getByRole('textbox', { name: 'Paste an emoji' }));
    await user.paste('🦄');
    expect(r.puts.at(-1)).toEqual({ 'queue.emoji': 'acme/app=🧊;acme/web=🦄' });
  });
  // @req FR:reactor/board-page/settings.repos.icon.auto
  it('removes the saved icon on Use automatic', async () => {
    const user = userEvent.setup();
    const r = await show();
    const dlg = await open(user, 'acme/app');
    await user.click(within(dlg).getByRole('button', { name: /^Use automatic/ }));
    expect(r.puts.at(-1)).toEqual({ 'queue.emoji': '' });
  });
  /**
   * @req FR:reactor/board-page/settings.repos.icon.keys
   * @req FR:reactor/board-page/settings.keys
   */
  it('moves with the arrow keys, picks on Enter, and closes on Esc with the focus back on the icon button', async () => {
    const user = userEvent.setup();
    const r = await show();
    let dlg = await open(user);
    const btn = within(rowOf('acme/web')).getByRole('button', { name: /^Icon for/ });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Choose an icon' })).toBeNull();
    expect(btn).toHaveFocus();
    dlg = await open(user);
    const grid = within(dlg).getByRole('group', { name: 'All' });
    const cells = within(grid).getAllByRole('button');
    cells[0]!.focus();
    await user.keyboard('{ArrowRight}{ArrowDown}');
    expect(cells[9]).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(r.puts.at(-1)!['queue.emoji']).toContain(`acme/web=${cells[9]!.textContent}`);
  });
});

describe('add repo', () => {
  /** @req FR:reactor/board-page/settings.repos.add */
  it('searches GitHub, adds the pick to queue.owners, and then shows Added', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(screen.getByRole('button', { name: 'Add repo' }));
    await user.type(screen.getByRole('textbox', { name: 'Search GitHub or type owner/repo' }), 'zed');
    await user.click(await screen.findByRole('button', { name: 'Add gamma/zed-one' }, { timeout: 3000 }));
    expect(r.puts.at(-1)).toEqual({ 'queue.owners': 'acme,beta/lib,gamma/zed-one' });
    expect(await screen.findByText('Added gamma/zed-one.')).toBeInTheDocument();
    expect(screen.getAllByText('Added').length).toBeGreaterThan(0);
  });
  /**
   * @req FR:reactor/board-page/settings.repos.add
   * @req FR:reactor/board-page/settings.keys
   */
  it('takes owner/repo typed by hand, and closes on Esc with the focus on Add repo', async () => {
    const user = userEvent.setup();
    const r = await show();
    const add = screen.getByRole('button', { name: 'Add repo' });
    await user.click(add);
    await user.type(screen.getByRole('textbox', { name: 'Search GitHub or type owner/repo' }), 'gamma/tool{Enter}');
    expect(r.puts.at(-1)).toEqual({ 'queue.owners': 'acme,beta/lib,gamma/tool' });
    expect(r.h.searchRepos).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Search GitHub or type owner/repo' })).toBeNull();
    expect(add).toHaveFocus();
  });
});

describe('owners and projects', () => {
  /**
   * @req FR:reactor/board-page/settings.owners
   * @req FR:reactor/board-page/settings.owners.add
   * @req FR:reactor/board-page/settings.owners.remove
   */
  it('lists the owners with a repo count, adds one from a field, and removes one with an Undo', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(screen.getByRole('button', { name: 'Owners' }));
    expect(screen.getByText('2 repos')).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Owner name' }), 'gamma');
    await user.click(screen.getByRole('button', { name: 'Add owner' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.owners': 'acme,beta/lib,gamma' });
    await user.click(screen.getByRole('button', { name: 'Remove owner acme' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.owners': 'beta/lib,gamma' });
    expect(await screen.findByText('Removed owner acme. 2 repos left the board.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(r.get()['queue.owners']).toBe('acme,beta/lib,gamma');
  });
  // @req FR:reactor/board-page/settings.projects
  it('orders the projects with move up and move down buttons', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ ...START, 'queue.projects': 'Core=acme/app;Tools=beta' }));
    await user.click(screen.getByRole('button', { name: /^Projects/ }));
    expect(screen.getByRole('button', { name: 'Move Core up' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Move Tools up' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.projects': 'Tools=beta;Core=acme/app' });
  });
});

describe('first run', () => {
  /** @req FR:reactor/board-page/settings.first */
  it('offers Add an owner and Add a repo when the policy names no owner', async () => {
    const user = userEvent.setup();
    await show(rig({}));
    const hero = screen.getByText('Choose what the board reads').closest('.rx-first') as HTMLElement;
    await user.click(within(hero).getByRole('button', { name: 'Add a repo' }));
    expect(screen.getByRole('textbox', { name: 'Search GitHub or type owner/repo' })).toBeInTheDocument();
    await user.click(within(hero).getByRole('button', { name: 'Add an owner' }));
    expect(screen.getByRole('heading', { name: 'Owners' })).toBeInTheDocument();
  });
  it('shows no first-run buttons once an owner is set', async () => {
    await show();
    expect(screen.queryByText('Choose what the board reads')).toBeNull();
  });
});
