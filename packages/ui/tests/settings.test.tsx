import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView, type PolicyView, type QueueHost } from '../src';

const FILE = '/home/me/.catalyst/reactor.json';
const START: Record<string, string> = { 'queue.owners': 'acme,beta/lib', 'queue.emoji': 'acme/app=🧊' };
type User = ReturnType<typeof userEvent.setup>;

/** A host over an in-memory policy file, which answers like the policy route. */
function rig(values: Record<string, string> = START, extra: Record<string, unknown> = {}) {
  let cur = { ...values };
  const puts: Record<string, string>[] = [];
  const view = (): PolicyView => ({ file: FILE, values: { ...cur }, repos: [{ repo: 'acme/app', project: 'acme', excluded: false }, { repo: 'acme/web', project: 'acme', excluded: false }] });
  const h = {
    queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [{ repo: 'acme/app' }, { repo: 'acme/app' }, { repo: 'acme/web' }], repos: [{ repo: 'acme/app', project: 'acme' }, { repo: 'acme/web', project: 'acme' }] }) as never),
    subscribe: vi.fn(() => () => undefined),
    act: vi.fn(async () => undefined),
    open: vi.fn(),
    policy: vi.fn(async (next?: Record<string, string>) => { if (next) { puts.push(next); cur = { ...cur, ...next }; } return view(); }),
    searchRepos: vi.fn(async (q: string) => [`gamma/${q}-one`, 'acme/app']),
    ...extra,
  } satisfies QueueHost & Record<string, unknown>;
  return { h, puts, get: () => cur };
}
const done = vi.fn();
/** Settings, with every project open unless told otherwise. */
const show = async (r = rig(), o: { open?: boolean; search?: string } = {}) => {
  if (o.open !== false) localStorage.setItem('reactor.settings.open', JSON.stringify(['acme', 'beta', 'Core', 'Tools', 'New project']));
  const ui = render(<SettingsView host={r.h} onDone={done} search={o.search} />);
  await screen.findByRole('heading', { level: 2, name: 'Settings' });
  await screen.findAllByRole('region');
  return { ...r, ui };
};
const rowOf = (repo: string) => screen.getByText(repo, { selector: '.rx-m' }).closest('.rx-row') as HTMLElement;
const menu = async (user: User, name: string, item: string | RegExp, role = 'menuitem') => { await user.click(screen.getAllByRole('button', { name: `More for ${name}` })[0]!); await user.click(await screen.findByRole(role, { name: item })); };

beforeEach(() => { localStorage.clear(); done.mockClear(); });
afterEach(() => { vi.useRealTimers(); });

describe('the page', () => {
  /**
   * @req FR:reactor/board-page/settings.@view
   * @req FR:reactor/board-page/settings.@view.single
   * @req FR:reactor/board-page/settings.@view.bar
   * @req FR:reactor/board-page/settings.structure
   * @req FR:reactor/board-page/settings.structure.once
   * @req FR:reactor/board-page/settings.path
   */
  it('shows one page of cards: projects with their repos, then GitHub sources, Appearance, and About with the policy path', async () => {
    await show();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(screen.getByText('Every change saves at once. Undo is one click away.')).toBeInTheDocument();
    expect(screen.getAllByRole('region').map((p) => p.getAttribute('data-project'))).toEqual(['acme', 'beta']);
    expect(within(screen.getByRole('region', { name: 'beta' })).getByText('beta/lib', { selector: '.rx-m' })).toBeInTheDocument();
    expect(screen.getAllByText('acme/app', { selector: '.rx-m' }).length).toBe(1);
    expect(screen.getByText(FILE)).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(expect.arrayContaining(['Projects', 'GitHub sources', 'Appearance', 'About']));
    expect(document.querySelector('header, nav')).toBeNull();
  });
  /**
   * @req FR:reactor/board-page/settings.structure.collapse
   * @req FR:reactor/board-page/settings.repos.search
   */
  it('starts every project collapsed with the emoji of its repos, keeps what the owner opens, and opens a match of the search', async () => {
    const user = userEvent.setup();
    const r = await show(rig(), { open: false });
    expect(screen.queryByText('acme/app', { selector: '.rx-m' })).toBeNull();
    expect(screen.getByRole('region', { name: 'acme' }).querySelector('.rx-strip')).toHaveTextContent('🧊');
    await user.click(screen.getByRole('button', { name: 'Expand acme' }));
    expect(screen.getByText('acme/app', { selector: '.rx-m' })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('reactor.settings.open')!)).toEqual(['acme']);
    r.ui.unmount();
    localStorage.removeItem('reactor.settings.open');
    render(<SettingsView host={r.h} onDone={done} search="we" />);
    expect(await screen.findByText('acme/web', { selector: '.rx-m' })).toBeInTheDocument();
    expect(screen.queryByText('acme/app', { selector: '.rx-m' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'beta' })).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.repos.show */
  it('filters by the views All, Included, Excluded, Focus, and Ignored', async () => {
    const user = userEvent.setup();
    await show(rig({ ...START, 'queue.exclude-repos': 'acme/web', 'queue.focus': 'acme/app', 'queue.ignore': 'beta/lib' }));
    const names = () => [...document.querySelectorAll('.rx-rr .rx-nm2 .rx-m:nth-child(2)')].map((e) => e.textContent);
    const view = async (name: string) => { await user.selectOptions(screen.getByRole('combobox', { name: 'Show' }), name); return names(); };
    expect(await view('Excluded')).toEqual(['acme/web']);
    expect(await view('Focus')).toEqual(['acme/app']);
    expect(await view('Ignored')).toEqual(['beta/lib']);
    expect(await view('Included')).toEqual(['acme/app', 'beta/lib']);
    expect((await view('All')).length).toBe(3);
  });
  /**
   * @req FR:reactor/board-page/settings.@view.done
   * @req FR:reactor/board-page/settings.keys
   */
  it('closes on Esc, and leaves Esc to an icon picker or an inline editor first', async () => {
    const user = userEvent.setup();
    await show();
    await user.click(within(rowOf('acme/web')).getByRole('button', { name: /^Icon for/ }));
    await user.keyboard('{Escape}');
    expect(done).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Rename acme' }));
    await user.keyboard('{Escape}');
    expect(done).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(done).toHaveBeenCalledTimes(1);
  });
});

describe('repos', () => {
  /**
   * @req FR:reactor/board-page/settings.repos.include
   * @req FR:reactor/board-page/settings.live
   * @req FR:reactor/board-page/settings.live.toast
   * @req FR:reactor/board-page/settings.live.undo
   */
  it('saves a repo that is switched off in queue.exclude-repos, says what changed, and Undo restores the whole policy', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf('acme/web')).getByRole('switch', { name: 'Include acme/web' }));
    await user.click(within(rowOf('acme/app')).getByRole('switch', { name: 'Include acme/app' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.exclude-repos': 'acme/web,acme/app' });
    expect(await screen.findByText('Excluded app. 2 PRs left the board.')).toBeInTheDocument();
    expect(within(rowOf('acme/app')).getByText('· hidden from board')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(r.puts.at(-1)).toMatchObject({ 'queue.owners': 'acme,beta/lib', 'queue.exclude-repos': 'acme/web' });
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
  it('saves Focus in queue.focus and Ignore in queue.ignore from the menu, and tags only the flags that are on', async () => {
    const user = userEvent.setup();
    const r = await show();
    expect(within(rowOf('acme/app')).queryByText('Focus')).toBeNull();
    await menu(user, 'acme/app', 'Focus', 'menuitemcheckbox');
    await user.keyboard('{Escape}');
    expect(r.puts.at(-1)).toEqual({ 'queue.focus': 'acme/app' });
    expect(within(rowOf('acme/app')).getByText('Focus', { selector: '.rx-tag' })).toBeInTheDocument();
    await menu(user, 'acme/app', 'Ignore PRs from this repo', 'menuitemcheckbox');
    expect(r.puts.at(-1)).toEqual({ 'queue.ignore': 'acme/app' });
    expect(within(rowOf('acme/app')).getByText('Ignored', { selector: '.rx-tag' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.repos.ignore.prs */
  it('lists an ignored PR apart from the repo rows, and stops ignoring it', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ ...START, 'queue.ignore': 'acme/web#918' }));
    const box = screen.getByRole('group', { name: 'Ignored PRs' });
    expect(document.querySelectorAll('.rx-rr').length).toBe(3);
    await user.click(within(box).getByRole('button', { name: 'Stop ignoring acme/web#918' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.ignore': '' });
  });
  /**
   * @req FR:reactor/board-page/settings.repos.remove
   * @req FR:reactor/board-page/settings.repos.remove.owner
   */
  it('enables Remove only for a repo added by hand, and says to remove the account for the others', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(screen.getByRole('button', { name: 'More for acme/app' }));
    expect(await screen.findByRole('menuitem', { name: 'Remove the account to drop it' })).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');
    await menu(user, 'beta/lib', 'Remove');
    expect(r.puts.at(-1)).toEqual({ 'queue.owners': 'acme' });
    expect(await screen.findByText('Removed lib.')).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.repos.name */
  it('renames a repo, saves it in queue.names, and restores the repo name when the field is empty', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf('acme/web')).getByRole('button', { name: 'Rename acme/web' }));
    await user.keyboard('The web{Enter}');
    expect(r.puts.at(-1)).toEqual({ 'queue.names': 'acme/web=The web' });
    expect(within(rowOf('acme/web')).getByRole('button', { name: 'Rename acme/web' })).toHaveTextContent('The web');
    await menu(user, 'acme/web', 'Rename');
    await user.clear(screen.getByRole('textbox', { name: 'Name of acme/web' }));
    await user.keyboard('{Enter}');
    expect(r.puts.at(-1)).toEqual({ 'queue.names': '' });
  });
  /** @req FR:reactor/board-page/settings.structure.move */
  it('moves a repo to another project, or to a new one, and opens it on GitHub', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(screen.getByRole('button', { name: 'More for acme/web' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Move to project' }));
    await user.click(await screen.findByRole('menuitem', { name: 'beta' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.projects': 'beta=beta|acme/web' });
    await user.click(screen.getByRole('button', { name: 'More for acme/app' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Move to project' }));
    await user.click(await screen.findByRole('menuitem', { name: 'New project…' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.projects': 'beta=beta|acme/web;New project=acme/app' });
    await menu(user, 'beta/lib', 'Open on GitHub');
    expect(r.h.open).toHaveBeenCalledWith('https://github.com/beta/lib', { external: true });
  });
});

describe('icons', () => {
  const open = async (user: User, repo = 'acme/web') => { await user.click(within(rowOf(repo)).getByRole('button', { name: /^Icon for/ })); return screen.getByRole('dialog', { name: 'Choose an icon' }); };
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
  /** @req FR:reactor/board-page/settings.repos.icon.keys */
  it('moves with the arrow keys, picks on Enter, and closes on Esc with the focus back on the icon button', async () => {
    const user = userEvent.setup();
    const r = await show();
    let dlg = await open(user);
    const btn = within(rowOf('acme/web')).getByRole('button', { name: /^Icon for/ });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Choose an icon' })).toBeNull();
    expect(btn).toHaveFocus();
    dlg = await open(user);
    const cells = within(within(dlg).getByRole('group', { name: 'All' })).getAllByRole('button');
    cells[0]!.focus();
    await user.keyboard('{ArrowRight}{ArrowDown}');
    expect(cells[9]).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(r.puts.at(-1)!['queue.emoji']).toContain(`acme/web=${cells[9]!.textContent}`);
  });
  /** @req FR:reactor/board-page/settings.structure.icon */
  it('saves a project icon in queue.project-icons, from its tile or its menu', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(screen.getByRole('button', { name: 'Icon for acme' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Choose an icon' })).getByRole('button', { name: '🚀' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.project-icons': 'acme=🚀' });
    await menu(user, 'beta', 'Change icon…');
    expect(screen.getByRole('dialog', { name: 'Choose an icon' })).toBeInTheDocument();
  });
});

describe('projects', () => {
  /**
   * @req FR:reactor/board-page/settings.structure.name
   * @req FR:reactor/board-page/settings.edit
   */
  it('renames a project in place: click, F2, or the menu; Enter saves, Esc cancels, empty reverts', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(screen.getByRole('button', { name: 'Rename acme' }));
    await user.keyboard('{Escape}');
    expect(r.puts).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Rename acme' }));
    await user.clear(screen.getByRole('textbox', { name: 'Name of project acme' }));
    await user.keyboard('{Enter}');
    expect(r.puts).toEqual([]);
    screen.getByRole('button', { name: 'Rename acme' }).focus();
    await user.keyboard('{F2}Core apps{Enter}');
    expect(r.puts.at(-1)).toEqual({ 'queue.projects': 'Core apps=acme' });
    expect(await screen.findByText('Renamed acme to Core apps.')).toBeInTheDocument();
    await menu(user, 'beta', 'Rename');
    expect(screen.getByRole('textbox', { name: 'Name of project beta' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.structure.new */
  it('adds a project with no source, open, with its name ready to edit', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(screen.getByRole('button', { name: '+ New project' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.projects': 'New project=' });
    expect(await screen.findByRole('textbox', { name: 'Name of project New project' })).toHaveFocus();
    await user.keyboard('Tools{Enter}');
    expect(r.puts.at(-1)).toEqual({ 'queue.projects': 'Tools=' });
  });
  /**
   * @req FR:reactor/board-page/settings.structure.order
   * @req FR:reactor/board-page/settings.structure.remove
   */
  it('orders named projects from the menu, and deletes one so its repos return to their owners, with an Undo', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ ...START, 'queue.projects': 'Core=acme/app;Tools=beta' }));
    await user.click(screen.getByRole('button', { name: 'More for Core' }));
    expect(await screen.findByRole('menuitem', { name: 'Move up' })).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');
    await menu(user, 'Tools', 'Move up');
    expect(r.puts.at(-1)).toEqual({ 'queue.projects': 'Tools=beta;Core=acme/app' });
    await menu(user, 'Tools', 'Delete project');
    expect(r.puts.at(-1)).toEqual({ 'queue.projects': 'Core=acme/app' });
    expect(await screen.findByText('Deleted project Tools. Its repos went back to their owners.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(r.get()['queue.projects']).toBe('Tools=beta;Core=acme/app');
  });
  /** @req FR:reactor/board-page/settings.structure.show */
  it('shows a mixed Show on board switch, and sets every repo of the project at once', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ ...START, 'queue.exclude-repos': 'acme/web' }));
    const sw = screen.getByRole('switch', { name: 'Show acme on board' });
    expect(sw).toHaveAttribute('aria-checked', 'mixed');
    await user.click(sw);
    expect(r.puts.at(-1)).toEqual({ 'queue.exclude-repos': '' });
    expect(screen.getByRole('switch', { name: 'Show acme on board' })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('switch', { name: 'Show acme on board' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.exclude-repos': 'acme/app,acme/web' });
    expect(screen.getByRole('switch', { name: 'Show acme on board' })).toHaveAttribute('aria-checked', 'false');
  });
  /** @req FR:reactor/board-page/settings.structure.rules */
  it('edits the match rules of a named project as removable tokens', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ ...START, 'queue.projects': 'Core=acme' }));
    await menu(user, 'Core', 'Edit match rules…');
    const box = screen.getByRole('group', { name: 'Match rules' });
    await user.type(within(box).getByRole('textbox', { name: 'Add an owner or owner/repo' }), 'beta/lib{Enter}');
    expect(r.puts.at(-1)).toEqual({ 'queue.projects': 'Core=acme|beta/lib' });
    await user.click(within(screen.getByRole('group', { name: 'Match rules' })).getByRole('button', { name: 'Remove rule acme' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.projects': 'Core=beta/lib' });
  });
});

describe('GitHub sources', () => {
  const field = () => screen.getByRole('textbox', { name: 'Search GitHub, or type an owner or owner/repo' });
  /**
   * @req FR:reactor/board-page/settings.structure.source
   * @req FR:reactor/board-page/settings.repos.add
   */
  it('lists the accounts and repos with their counts, searches GitHub, and adds the pick to queue.owners', async () => {
    const user = userEvent.setup();
    const r = await show();
    expect(within(document.querySelector('[data-source=acme]') as HTMLElement).getByText('account · 2 repos')).toBeInTheDocument();
    expect(within(document.querySelector('[data-source="beta/lib"]') as HTMLElement).getByText('repo · 1 repos')).toBeInTheDocument();
    await user.type(field(), 'zed');
    await user.click(await screen.findByRole('button', { name: 'Add gamma/zed-one' }, { timeout: 3000 }));
    expect(r.puts.at(-1)).toEqual({ 'queue.owners': 'acme,beta/lib,gamma/zed-one' });
    expect(await screen.findByText('Added gamma/zed-one.')).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.structure.source */
  it('takes an account or owner/repo typed by hand, with no search', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.type(field(), 'delta/tool{Enter}');
    expect(r.puts.at(-1)).toEqual({ 'queue.owners': 'acme,beta/lib,delta/tool' });
    expect(r.h.searchRepos).not.toHaveBeenCalled();
    await user.type(field(), 'gamma{Enter}');
    expect(r.puts.at(-1)).toEqual({ 'queue.owners': 'acme,beta/lib,delta/tool,gamma' });
  });
  /** @req FR:reactor/board-page/settings.structure.source */
  it('removes a source from the owners and every project, with an Undo', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ ...START, 'queue.projects': 'Core=acme|beta/lib' }));
    const row = document.querySelector('[data-source="beta/lib"]') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'More for beta/lib' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.owners': 'acme', 'queue.projects': 'Core=acme' });
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(r.get()['queue.owners']).toBe('acme,beta/lib');
  });
  /** @req FR:reactor/board-page/settings.first */
  it('leads with a hero offering Add a GitHub account and Add a repo when the policy names no owner', async () => {
    const user = userEvent.setup();
    const r = rig({});
    render(<SettingsView host={r.h} onDone={done} />);
    const hero = (await screen.findByText('Choose what the board reads')).closest('.rx-first') as HTMLElement;
    expect(screen.getAllByRole('heading', { level: 3 })[0]).toHaveTextContent('GitHub sources');
    expect(within(hero).getByRole('button', { name: 'Add a GitHub account' })).toBeInTheDocument();
    await user.click(within(hero).getByRole('button', { name: 'Add a repo' }));
    await user.type(field(), 'gamma{Enter}');
    expect(r.puts.at(-1)).toMatchObject({ 'queue.owners': 'gamma' });
  });
  it('shows no first-run card once an owner is set', async () => {
    await show();
    expect(screen.queryByText('Choose what the board reads')).toBeNull();
  });
});

describe('appearance', () => {
  /** @req FR:reactor/board-page/settings.appearance */
  it('picks System, Light, or Dark, keeps it in the window storage, and tells the shell', async () => {
    const user = userEvent.setup();
    const setTheme = vi.fn();
    await show(rig(START, { setTheme }));
    const group = screen.getByRole('group', { name: 'Theme' });
    expect(within(group).getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(group).getByRole('button', { name: 'Dark' }));
    expect(setTheme).toHaveBeenCalledWith('dark');
    expect(localStorage.getItem('reactor.theme')).toBe('dark');
    expect(within(group).getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  });
});
