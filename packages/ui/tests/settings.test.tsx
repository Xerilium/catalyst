import { readFileSync } from "node:fs";
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { a11yFaults } from './a11y';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView, type PolicyView, type QueueHost } from '../src';
import { NotifyProvider, NotifyTray } from '../src/notify';

const FILE = '/home/me/.xe/config/reactor.json';
const START: Record<string, string> = { 'queue.owners': 'acme,beta/lib', 'queue.emoji': 'acme/app=🧊' };
type User = ReturnType<typeof userEvent.setup>;

/** A host over an in-memory policy file, which answers like the policy route. */
function rig(values: Record<string, string> = START, extra: Record<string, unknown> = {}) {
  let cur = { ...values };
  const puts: Record<string, string>[] = [];
  const view = (): PolicyView => ({ file: FILE, values: { ...cur }, repos: [{ repo: 'acme/app', collection: 'acme', excluded: false }, { repo: 'acme/web', collection: 'acme', excluded: false }] });
  const h = {
    queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [{ repo: 'acme/app' }, { repo: 'acme/app' }, { repo: 'acme/web' }], repos: [{ repo: 'acme/app', collection: 'acme' }, { repo: 'acme/web', collection: 'acme' }] }) as never),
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
/** Settings, with every collection open unless told otherwise. */
const show = async (r = rig(), o: { open?: boolean; search?: string } = {}) => {
  if (o.open !== false) localStorage.setItem('reactor.settings.open', JSON.stringify(['acme', 'beta', 'Core', 'Tools', 'New collection']));
  const ui = render(<SettingsView host={r.h} onDone={done} search={o.search} />);
  await screen.findByRole('heading', { level: 2, name: 'Settings' });
  await screen.findAllByRole('region');
  return { ...r, ui };
};
const rowOf = (repo: string) => screen.getByText(repo, { selector: '.rx-m' }).closest('.rx-srow') as HTMLElement;
const menu = async (user: User, name: string, item: string | RegExp, role = 'menuitem') => { await user.click(screen.getAllByRole('button', { name: `More for ${name}` })[0]!); await user.click(await screen.findByRole(role, { name: item })); };

beforeEach(() => { localStorage.clear(); done.mockClear(); });
afterEach(() => { vi.useRealTimers(); });

describe('the page', () => {
  // @req FR:reactor/board-page/look.a11y
  it('names every control of Settings', async () => {
    await show();
    expect(a11yFaults()).toEqual([]);
  });
  /**
   * @req FR:reactor/board-page/settings.@view
   * @req FR:reactor/board-page/settings.@view.single
   * @req FR:reactor/board-page/settings.@view.bar
   * @req FR:reactor/board-page/settings.structure
   * @req FR:reactor/board-page/settings.structure.once
   * @req FR:reactor/board-page/settings.about
   */
  it('shows one page of cards: collections with their repos, then Appearance and About, and names no policy file', async () => {
    await show();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(screen.queryByText(/Changes save at once/)).toBeNull();
    expect([...document.querySelectorAll('[data-collection]')].map((p) => p.getAttribute('data-collection'))).toEqual(['acme', 'beta']);
    expect(within(screen.getByRole('region', { name: 'beta' })).getByText('beta/lib', { selector: '.rx-m' })).toBeInTheDocument();
    expect(screen.getAllByText('acme/app', { selector: '.rx-m' }).length).toBe(1);
    expect(screen.queryByText(FILE)).toBeNull();
    expect(document.body).not.toHaveTextContent(/policy file|reactor\.json/i);
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Account', 'Appearance', 'Collections', 'Sweep']);
    expect(document.querySelector('header, nav')).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.order */
  it('orders the sections Account, Appearance, Collections, Sweep, and Logs, with Catalyst repos and Other repos as folds of Sweep', async () => {
    await show(rig(START, { catalyst: async () => ({ current: '1.0.0', repos: {} }), openLog: async () => undefined }));
    await screen.findByRole('heading', { level: 3, name: 'Logs' });
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Account', 'Appearance', 'Collections', 'Sweep', 'Logs']);
    const sweep = screen.getByRole('region', { name: 'Sweep' });
    expect([...sweep.querySelectorAll('.rx-sfold')].map((f) => f.getAttribute('aria-label'))).toEqual(['Options', 'Limits', 'Catalyst repos', 'Other repos']);
  });
  /**
   * @req FR:reactor/board-page/settings.structure.collapse
   * @req FR:reactor/board-page/settings.repos.search
   */
  it('starts every collection collapsed with the emoji of its repos, keeps what the owner opens, and opens a match of the search', async () => {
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
  it('filters by the views All, Included, and Excluded, with no Ignored or Review every PR view', async () => {
    const user = userEvent.setup();
    await show(rig({ ...START, 'queue.exclude-repos': 'acme/web', 'queue.focus': 'acme/app' }));
    const names = () => [...document.querySelectorAll('.rx-rr .rx-c2')].map((e) => e.textContent);
    const view = async (name: string) => { await user.selectOptions(screen.getByRole('combobox', { name: 'Show' }), name); return names(); };
    expect(await view('Excluded')).toEqual(['acme/web']);
    expect([...screen.getByRole('combobox', { name: 'Show' }).querySelectorAll('option')].map((o) => o.textContent)).toEqual(['All', 'Included', 'Excluded']);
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
  // @req FR:reactor/board-page/settings.repos.count
  it('saves a repo that is switched off in queue.exclude-repos, says what changed, and Undo restores the whole policy', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(within(rowOf('acme/web')).getByRole('switch', { name: 'Include acme/web' }));
    await user.click(within(rowOf('acme/app')).getByRole('switch', { name: 'Include acme/app' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.exclude-repos': 'acme/web,acme/app' });
    expect(await screen.findByText('Excluded app. 2 PRs left the board.')).toBeInTheDocument();
    expect(within(rowOf('acme/app')).getByText('2 open')).toBeInTheDocument();
    expect(screen.queryByText('hidden from board')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(r.puts.at(-1)).toMatchObject({ 'queue.owners': 'acme,beta/lib', 'queue.exclude-repos': 'acme/web' });
    expect(await screen.findByText('Undone.')).toBeInTheDocument();
  });
  /**
   * @req FR:reactor/board-page/settings.live.toast
   * @req FR:reactor/board-page/settings.live.undo
   */
  it('shows each change in the status line with Undo, and adds nothing to the Notifications tray', async () => {
    const user = userEvent.setup();
    const r = rig();
    localStorage.setItem('reactor.settings.open', JSON.stringify(['acme']));
    render(<NotifyProvider><NotifyTray place="top" /><SettingsView host={r.h} onDone={done} /></NotifyProvider>);
    await screen.findByRole('heading', { level: 2, name: 'Settings' });
    await screen.findAllByRole('region');
    await user.click(within(rowOf('acme/app')).getByRole('switch', { name: 'Include acme/app' }));
    const line = (await screen.findByText('Excluded app. 2 PRs left the board.')).closest('.rx-toast') as HTMLElement;
    expect(line).not.toBeNull();
    expect(document.querySelector('.rx-ntoast')?.textContent ?? '').not.toContain('Excluded');
    expect(screen.getByRole('button', { name: /^Notifications/ })).not.toHaveAccessibleName(/unread/);
    await user.click(within(line).getByRole('button', { name: 'Undo' }));
    expect(r.puts.at(-1)).toMatchObject({ 'queue.owners': 'acme,beta/lib' });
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
  it('offers no Review every PR, focus tag, or Ignore in the repo menu', async () => {
    const user = userEvent.setup();
    await show(rig({ ...START, 'queue.focus': 'acme/app' }));
    expect(within(rowOf('acme/app')).queryByText('You review')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'More for acme/app' }));
    await screen.findAllByRole('menuitem');
    expect(screen.queryByRole('menuitemcheckbox')).toBeNull();
    expect(screen.queryByText('Review every PR')).toBeNull();
  });
  /**
   * @req FR:reactor/board-page/settings.repos.columns
   * @req FR:reactor/board-page/settings.repos.order
   */
  it('puts the name, owner/repo, and open count in their own columns, sorted by name', async () => {
    await show();
    const row = rowOf('acme/app');
    expect(row.querySelector('.rx-c1')).toHaveTextContent('app');
    expect(row.querySelector('.rx-c2')).toHaveTextContent('acme/app');
    expect(row.querySelector('.rx-c3')).toHaveTextContent('2 open');
    expect([...within(screen.getByRole('region', { name: 'acme' })).getAllByText(/^acme\//, { selector: '.rx-c2' })].map((e) => e.textContent)).toEqual(['acme/app', 'acme/web']);
  });
  /** @req FR:reactor/board-page/settings.repos.order */
  it('lists shown repos before hidden ones, then by open count, then by name, and sorts again only when the collection opens', async () => {
    const user = userEvent.setup();
    await show();
    const order = () => [...document.querySelectorAll('[data-collection=acme] .rx-c2')].map((e) => e.textContent);
    expect(order()).toEqual(['acme/app', 'acme/web']);
    await user.click(within(rowOf('acme/app')).getByRole('switch', { name: 'Include acme/app' }));
    await user.click(within(rowOf('acme/app')).getByRole('button', { name: 'Rename acme/app' }));
    await user.keyboard('zzz{Enter}');
    expect(order()).toEqual(['acme/app', 'acme/web']);
    await user.click(screen.getByRole('button', { name: 'Collapse acme' }));
    await user.click(screen.getByRole('button', { name: 'Expand acme' }));
    expect(order()).toEqual(['acme/web', 'acme/app']);
  });
  /**
   * @req FR:reactor/board-page/settings.repos.remove
   * @req FR:reactor/board-page/settings.repos.remove.owner
   */
  it('enables Remove only for a repo added by hand, and says to remove the account for the others', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(screen.getByRole('button', { name: 'More for acme/app' }));
    expect(await screen.findByRole('menuitem', { name: 'Remove the account to remove this repo' })).toHaveAttribute('aria-disabled', 'true');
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
  it('moves a repo to another collection, or to a new one, and opens it on GitHub', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(screen.getByRole('button', { name: 'More for acme/web' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Move to collection' }));
    await user.click(await screen.findByRole('menuitem', { name: 'beta' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.collections': 'beta=beta|acme/web' });
    await user.click(screen.getByRole('button', { name: 'More for acme/app' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Move to collection' }));
    await user.click(await screen.findByRole('menuitem', { name: 'New collection…' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.collections': 'beta=beta|acme/web;New collection=acme/app' });
    await menu(user, 'beta/lib', 'Open on GitHub');
    expect(r.h.open).toHaveBeenCalledWith('https://github.com/beta/lib', { external: true });
  });
});

describe('icons', () => {
  const open = async (user: User, repo = 'acme/web') => { await user.click(within(rowOf(repo)).getByRole('button', { name: /^Icon for/ })); return screen.findByRole('dialog', { name: 'Choose an icon' }); };
  /**
   * @req FR:reactor/board-page/settings.repos.icon
   * @req FR:reactor/board-page/settings.repos.icon.set
   */
  it('offers the whole emoji set in categories with a tab each, searches it, and saves the pick in queue.emoji', async () => {
    const user = userEvent.setup();
    const r = await show();
    const dlg = await open(user);
    expect(within(dlg).getByRole('tab', { name: 'Icons' })).toHaveAttribute('aria-selected', 'true');
    await user.click(within(dlg).getByRole('tab', { name: 'Emoji' }));
    const sections = [...dlg.querySelectorAll('[data-section]')].map((x) => x.getAttribute('data-section'));
    expect(sections).toEqual(['Smileys', 'People', 'Animals', 'Food', 'Travel', 'Activities', 'Objects', 'Symbols', 'Flags']);
    expect(within(dlg).getByRole('group', { name: 'Icon categories' }).querySelectorAll('button').length).toBe(9);
    expect(dlg.querySelectorAll('[data-cell]').length).toBeGreaterThan(1500);
    expect(within(dlg).queryByText('Recent')).toBeNull();
    expect(within(dlg).queryByRole('textbox', { name: 'Paste an emoji' })).toBeNull();
    await user.type(within(dlg).getByRole('searchbox', { name: 'Search icons' }), 'rocket');
    await user.click(within(dlg).getByRole('button', { name: '🚀' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.emoji': 'acme/app=🧊;acme/web=🚀' });
  });
  it('says so when no icon matches the search', async () => {
    const user = userEvent.setup();
    await show();
    const dlg = await open(user);
    await user.type(within(dlg).getByRole('searchbox', { name: 'Search icons' }), 'zzzzqq');
    expect(within(dlg).getByText('No icons match “zzzzqq”. Try another word.')).toBeInTheDocument();
  });
  // @req FR:reactor/board-page/settings.repos.icon.default
  it('removes the saved icon on Use default', async () => {
    const user = userEvent.setup();
    const r = await show();
    const dlg = await open(user, 'acme/app');
    expect(within(dlg).queryByRole('button', { name: /Use automatic/ })).toBeNull();
    await user.click(within(dlg).getByRole('button', { name: /^Use default/ }));
    expect(r.puts.at(-1)).toEqual({ 'queue.emoji': '' });
  });
  /**
   * @req FR:reactor/board-page/settings.repos.icon.keys
   * @req FR:reactor/board-page/settings.repos.icon.focus
   */
  it('enters the grid on ArrowDown from the search field, moves with the arrows, picks on Enter, and closes on Esc with the focus on the icon button', async () => {
    const user = userEvent.setup();
    const r = await show();
    let dlg = await open(user);
    const btn = within(rowOf('acme/web')).getByRole('button', { name: /^Icon for/ });
    const search = within(dlg).getByRole('searchbox', { name: 'Search icons' });
    expect(search).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    const cells = [...dlg.querySelectorAll<HTMLButtonElement>('[data-cell]')];
    expect(cells[0]).toHaveFocus();
    await user.keyboard('{ArrowRight}{ArrowDown}');
    expect(cells[9]).toHaveFocus();
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(search).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Choose an icon' })).toBeNull();
    expect(btn).toHaveFocus();
    expect(done).not.toHaveBeenCalled();
    dlg = await open(user);
    await user.keyboard('{ArrowDown}{ArrowRight}{ArrowDown}{Enter}');
    expect(r.puts.at(-1)!['queue.emoji']).toContain(`acme/web=${cells[9]!.textContent}`);
    expect(screen.queryByRole('dialog', { name: 'Choose an icon' })).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.repos.icon.focus */
  it('opens outside the card, so no card clips the focus ring', async () => {
    const user = userEvent.setup();
    await show();
    const dlg = await open(user);
    expect(dlg.closest('.rx-card')).toBeNull();
    expect(document.body.contains(dlg)).toBe(true);
  });
  /** @req FR:reactor/board-page/settings.structure.icon */
  it('saves a collection icon in queue.collection-icons, from its tile or its menu', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(screen.getByRole('button', { name: 'Icon for acme' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Choose an icon' })).getByRole('button', { name: 'Rocket' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.collection-icons': 'acme=fluent:Rocket' });
    await menu(user, 'beta', 'Change icon…');
    expect(await screen.findByRole('dialog', { name: 'Choose an icon' })).toBeInTheDocument();
  });
});

describe('collections', () => {
  /**
   * @req FR:reactor/board-page/settings.structure.name
   * @req FR:reactor/board-page/settings.edit
   */
  it('renames a collection in place: click, F2, or the menu; Enter saves, Esc cancels, empty reverts', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(screen.getByRole('button', { name: 'Rename acme' }));
    await user.keyboard('{Escape}');
    expect(r.puts).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Rename acme' }));
    await user.clear(screen.getByRole('textbox', { name: 'Name of collection acme' }));
    await user.keyboard('{Enter}');
    expect(r.puts).toEqual([]);
    screen.getByRole('button', { name: 'Rename acme' }).focus();
    await user.keyboard('{F2}Core apps{Enter}');
    expect(r.puts.at(-1)).toEqual({ 'queue.collections': 'Core apps=acme' });
    expect(await screen.findByText('Renamed acme to Core apps.')).toBeInTheDocument();
    await menu(user, 'beta', 'Rename');
    expect(screen.getByRole('textbox', { name: 'Name of collection beta' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.structure.new */
  it('adds a collection with no source, open, with its name ready to edit', async () => {
    const user = userEvent.setup();
    const r = await show();
    await user.click(screen.getByRole('button', { name: 'New collection' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.collections': 'New collection=' });
    expect(await screen.findByRole('textbox', { name: 'Name of collection New collection' })).toHaveFocus();
    await user.keyboard('Tools{Enter}');
    expect(r.puts.at(-1)).toEqual({ 'queue.collections': 'Tools=' });
  });
  /**
   * @req FR:reactor/board-page/settings.structure.order
   * @req FR:reactor/board-page/settings.structure.remove
   */
  it('orders named collections from the menu, and deletes one so its repos return to their owners, with an Undo', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ ...START, 'queue.collections': 'Core=acme/app;Tools=beta' }));
    await user.click(screen.getByRole('button', { name: 'More for Core' }));
    expect(await screen.findByRole('menuitem', { name: 'Move up' })).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');
    await menu(user, 'Tools', 'Move up');
    expect(r.puts.at(-1)).toEqual({ 'queue.collections': 'Tools=beta;Core=acme/app' });
    await menu(user, 'Tools', 'Delete collection');
    expect(r.puts.at(-1)).toEqual({ 'queue.collections': 'Core=acme/app' });
    expect(await screen.findByText('Deleted collection Tools. Its repos went back to their owners.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(r.get()['queue.collections']).toBe('Tools=beta;Core=acme/app');
  });
  /** @req FR:reactor/board-page/settings.structure.show */
  it('shows a mixed Show on board switch, and sets every repo of the collection at once', async () => {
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
  /**
   * @req FR:reactor/board-page/settings.repos.board
   * @req FR:reactor/queue/mine.excluded
   */
  it('lists a repo that has a row but no policy entry, so an owner entry\'s repo can be excluded, alone or with its collection', async () => {
    const user = userEvent.setup();
    const lab = { url: 'https://github.com/acme/lab/pull/9', repo: 'acme/lab', number: 9, collection: 'acme' };
    const r = await show(rig(START, { queue: vi.fn(async () => ({ v: 1, at: '2026-12-13T12:00:00Z', user: 'me', rows: [{ repo: 'acme/app' }, lab], repos: [{ repo: 'acme/app', collection: 'acme' }] }) as never) }));
    await user.click(within(rowOf('acme/lab')).getByRole('switch', { name: 'Include acme/lab' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.exclude-repos': 'acme/lab' });
    await user.click(screen.getByRole('switch', { name: 'Show acme on board' }));
    await user.click(screen.getByRole('switch', { name: 'Show acme on board' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.exclude-repos': expect.stringContaining('acme/lab') });
    expect(r.get()['queue.exclude-repos']).toContain('acme/app');
  });
  /** @req FR:reactor/board-page/settings.structure.row */
  it('opens and closes a collection on a click anywhere on its header row, and closes its Includes with it', async () => {
    const user = userEvent.setup();
    await show(rig(START), { open: false });
    const head = () => screen.getByRole('region', { name: 'acme' }).querySelector('.rx-ph') as HTMLElement;
    await user.click(head().querySelector('.rx-m')!);
    expect(screen.getByText('acme/app', { selector: '.rx-m' })).toBeInTheDocument();
    await menu(user, 'acme', 'Edit includes…');
    expect(screen.getByRole('group', { name: 'Includes' })).toBeInTheDocument();
    await user.click(head().querySelector('.rx-m')!);
    expect(screen.queryByText('acme/app', { selector: '.rx-m' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Includes' })).toBeNull();
    await user.click(head());
    expect(screen.queryByRole('group', { name: 'Includes' })).toBeNull();
    expect(screen.getByText('acme/app', { selector: '.rx-m' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.structure.strip */
  it('puts each emoji of the header strip in its own cell', async () => {
    await show();
    expect([...screen.getByRole('region', { name: 'acme' }).querySelectorAll('.rx-strip > span')].length).toBeGreaterThan(0);
  });
});

describe('includes', () => {
  const panel = () => screen.getByRole('group', { name: 'Includes' });
  const box = () => within(panel()).getByRole('textbox', { name: 'Add account or repo' });
  const named = () => rig({ ...START, 'queue.collections': 'Core=acme' });
  const openIncludes = async (user: User) => { const r = await show(named()); await menu(user, 'Core', 'Edit includes…'); return r; };
  /**
   * @req FR:reactor/board-page/settings.includes
   * @req FR:reactor/board-page/settings.includes.add
   * @req FR:reactor/board-page/settings.includes.close
   * @req FR:reactor/board-page/settings.includes.remove
   */
  it('lists the entries, adds one from the field, removes one, and closes with an X at the top right or Esc', async () => {
    const user = userEvent.setup();
    const r = await openIncludes(user);
    // The hint is in the info balloon of the title, not inline.
    expect(within(panel()).queryByText(/Use \* to match any text/)).toBeNull();
    await user.hover(within(panel()).getByRole('button', { name: 'Information' }));
    expect(await screen.findByText(/Use \* to match any text/)).toBeInTheDocument();
    await user.unhover(within(panel()).getByRole('button', { name: 'Information' }));
    expect(within(panel()).getByRole('textbox', { name: 'Add account or repo' })).toHaveAttribute('placeholder', 'account or account/repo');
    await user.type(box(), 'beta/lib{Enter}');
    expect(r.puts.at(-1)).toEqual({ 'queue.collections': 'Core=acme|beta/lib' });
    await user.click(within(panel()).getByRole('button', { name: 'Remove acme' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.owners': 'beta/lib', 'queue.collections': 'Core=beta/lib' });
    await user.click(within(panel()).getByRole('button', { name: 'Close includes' }));
    expect(screen.queryByRole('group', { name: 'Includes' })).toBeNull();
    await menu(user, 'Core', 'Edit includes…');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: 'Includes' })).toBeNull();
    expect(done).not.toHaveBeenCalled();
  });
  /** @req FR:reactor/board-page/settings.includes.wildcard */
  it('takes a wildcard entry', async () => {
    const user = userEvent.setup();
    const r = await openIncludes(user);
    await user.type(box(), 'beta/li*{Enter}');
    expect(r.puts.at(-1)).toEqual({ 'queue.owners': 'acme,beta/lib,beta/li*', 'queue.collections': 'Core=acme|beta/li*' });
  });
  /** @req FR:reactor/board-page/settings.includes.duplicate */
  it('shows Already in this collection under the field for a duplicate, and saves nothing', async () => {
    const user = userEvent.setup();
    const r = await openIncludes(user);
    await user.type(box(), 'ACME{Enter}');
    expect(within(panel()).getByRole('alert')).toHaveTextContent('Already in this collection');
    expect(box()).toHaveAttribute('aria-invalid', 'true');
    expect(r.puts).toEqual([]);
    await user.type(box(), 'x');
    expect(within(panel()).queryByRole('alert')).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.includes.edit */
  it('edits an entry in place on a click: Enter saves, Esc cancels, and a used entry shows the duplicate error', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ ...START, 'queue.collections': 'Core=acme|beta/lib' }));
    await menu(user, 'Core', 'Edit includes…');
    await user.click(within(panel()).getByRole('button', { name: 'Edit beta/lib' }));
    await user.keyboard('beta/*{Escape}');
    expect(r.puts).toEqual([]);
    await user.click(within(panel()).getByRole('button', { name: 'Edit beta/lib' }));
    await user.keyboard('beta/*{Enter}');
    expect(r.puts.at(-1)).toEqual({ 'queue.owners': 'acme,beta/*', 'queue.collections': 'Core=acme|beta/*' });
    await user.click(within(panel()).getByRole('button', { name: 'Edit acme' }));
    await user.keyboard('beta/*{Enter}');
    expect(within(panel()).getByRole('alert')).toHaveTextContent('Already in this collection');
  });
});

describe('first run and sources', () => {
  const field = () => screen.getByRole('textbox', { name: 'Search GitHub, or type an account or account/repo' });
  /** @req FR:reactor/board-page/settings.includes.add */
  it('has no GitHub sources card, and leads with the Account card that names who the board reads as', async () => {
    await show();
    expect(screen.queryByRole('heading', { name: 'GitHub sources' })).toBeNull();
    const card = screen.getByRole('region', { name: 'Account' });
    expect(card).toHaveTextContent('me');
    expect(screen.getAllByRole('heading', { level: 3 })[0]).toHaveTextContent('Account');
  });
  /**
   * @req FR:reactor/board-page/settings.account
   * @req FR:reactor/board-page/settings.account.menu
   * @req FR:reactor/board-page/settings.account.source
   * @req FR:reactor/board-page/settings.account.signout
   */
  it('puts Switch account, Sign out, and a Token source submenu with a check behind one ⋯ menu', async () => {
    const user = userEvent.setup();
    const view = { source: 'gh' as const, picked: 'auto' as const, order: ['env', 'gh'] as ('env' | 'gh')[], sources: [{ id: 'env' as const, label: 'GITHUB_TOKEN', has: false }, { id: 'gh' as const, label: 'GitHub CLI', has: true }] };
    const account = vi.fn(async (pick?: string) => ({ ...view, picked: (pick ?? 'auto') as 'auto' }));
    const command = vi.fn();
    await show(rig(START, { account, pane: { command, onState: () => () => undefined } } as never));
    const card = screen.getByRole('region', { name: 'Account' });
    expect(await within(card).findByText('Signed in via GitHub CLI')).toBeInTheDocument();
    expect(within(card).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['More for account']);
    await user.click(within(card).getByRole('button', { name: 'More for account' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Token source' }));
    expect(await screen.findByRole('menuitemradio', { name: 'Automatic' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('menuitemradio', { name: 'GITHUB_TOKEN' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('menuitem', { name: 'Tried in this order: GITHUB_TOKEN, GitHub CLI' })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitemradio', { name: 'GitHub CLI' }));
    expect(account).toHaveBeenLastCalledWith('gh');
    await user.click(within(card).getByRole('button', { name: 'More for account' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    expect(command).toHaveBeenCalledWith({ type: 'clear' });
    await user.click(within(card).getByRole('button', { name: 'More for account' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Switch account' }));
    expect(command).toHaveBeenCalledWith({ type: 'signin' });
  });
  /** @req FR:reactor/board-page/settings.account */
  it('is one container in one row of avatar, login over source, and one menu button, with no box inside it', async () => {
    const view = { source: 'gh' as const, picked: 'auto' as const, order: ['gh'] as 'gh'[], sources: [{ id: 'gh' as const, label: 'GitHub CLI', has: true }] };
    await show(rig(START, { account: async () => view, pane: { command: vi.fn(), onState: () => () => undefined } } as never));
    const card = screen.getByRole('region', { name: 'Account' });
    await within(card).findByText('Signed in via GitHub CLI');
    expect(card.querySelectorAll('.rx-card, .rx-via, section, fieldset').length).toBe(0);
    const row = card.querySelector('.rx-acrow')!;
    expect([...row.children].map((c) => c.className)).toEqual(['rx-av', 'rx-aid', 'rx-aact']);
    expect(row.querySelector('.rx-aact')!.querySelectorAll('button')).toHaveLength(1);
    expect(within(card).queryByRole('button', { name: 'Check sign-in' })).toBeNull();
    expect(within(card).queryByRole('button', { name: 'Token source' })).toBeNull();
  });
  /**
   * @req FR:reactor/board-page/settings.includes.add
   * @req FR:reactor/board-page/settings.repos.add
   */
  it('searches GitHub from the Includes field, and adds the pick to queue.owners and the collection', async () => {
    const user = userEvent.setup();
    const r = await show(rig({ ...START, 'queue.collections': 'Core=acme' }));
    await menu(user, 'Core', 'Edit includes…');
    await user.type(within(screen.getByRole('group', { name: 'Includes' })).getByRole('textbox', { name: 'Add account or repo' }), 'zed');
    await user.click(await screen.findByRole('button', { name: 'Add to includes gamma/zed-one' }, { timeout: 3000 }));
    expect(r.puts.at(-1)).toEqual({ 'queue.owners': 'acme,beta/lib,gamma/zed-one', 'queue.collections': 'Core=acme|gamma/zed-one' });
    expect(await screen.findByText('Added gamma/zed-one to Core.')).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/settings.includes.remove */
  it('removes a collection that an owner makes, from queue.owners, with an Undo', async () => {
    const user = userEvent.setup();
    const r = await show();
    await menu(user, 'beta', 'Remove');
    expect(r.puts.at(-1)).toEqual({ 'queue.owners': 'acme' });
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(r.get()['queue.owners']).toBe('acme,beta/lib');
  });
  /** @req FR:reactor/board-page/settings.first */
  it('leads with a hero offering Add a GitHub account and Add a repo when the policy names no owner', async () => {
    const user = userEvent.setup();
    const r = rig({});
    render(<SettingsView host={r.h} onDone={done} />);
    const hero = (await screen.findByText('Choose what Reactor reads')).closest('.rx-first') as HTMLElement;
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toContain('Get started');
    expect(within(hero).getByRole('button', { name: 'Add a GitHub account' })).toBeInTheDocument();
    await user.click(within(hero).getByRole('button', { name: 'Add a repo' }));
    await user.type(field(), 'gamma{Enter}');
    expect(r.puts.at(-1)).toMatchObject({ 'queue.owners': 'gamma' });
  });
  it('shows no first-run card once an owner is set', async () => {
    await show();
    expect(screen.queryByText('Choose what Reactor reads')).toBeNull();
  });
});

describe('appearance', () => {
  /**
   * @req FR:reactor/board-page/settings.layout
   * @req FR:reactor/board-page/settings.layout.keep
   */
  it('offers Groups as Layered or Flat under a Board section, in the same segmented control as Theme, with the hint in an info tip, and reports the pick', async () => {
    const user = userEvent.setup();
    const onLayout = vi.fn();
    const r = rig();
    render(<SettingsView host={r.h} onDone={done} layout="layered" onLayout={onLayout} />);
    await screen.findByRole('heading', { level: 2, name: 'Settings' });
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toContain('Board');
    const group = await screen.findByRole('group', { name: 'Groups' });
    const theme = screen.getByRole('group', { name: 'Theme' });
    expect(group.className).toBe(theme.className);
    expect(group.parentElement!.className).toBe(theme.parentElement!.className);
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual(['Layered', 'Flat']);
    expect(within(group).getByRole('button', { name: 'Layered' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('tooltip')).toBeNull();
    await user.click(within(screen.getByText('Groups').closest('.rx-srow') as HTMLElement).getByRole('button', { name: /information/i }));
    expect(await screen.findByText('Layered: Sub-groups sit under their parent. Flat: Every group is on one level.')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByText('Board groups')).toBeNull();
    await user.click(within(group).getByRole('button', { name: 'Flat' }));
    expect(onLayout).toHaveBeenCalledWith('flat');
  });
  /**
   * @req FR:reactor/board-page/settings.layout.guide
   * @req FR:reactor/board-page/guide
   * @req FR:reactor/board-page/guide.keys
   */
  it('links the Groups balloon to the groups guide, which lists every group and closes on Esc', async () => {
    const user = userEvent.setup();
    render(<SettingsView host={rig().h} onDone={done} layout="layered" onLayout={() => undefined} />);
    await screen.findByRole('group', { name: 'Groups' });
    const info = within(screen.getByText('Groups').closest('.rx-srow') as HTMLElement).getByRole('button', { name: /information/i });
    await user.hover(info);
    const balloon = await screen.findByRole('dialog', { name: 'Information' });
    expect(balloon).toHaveTextContent('Layered: Sub-groups sit under their parent.');
    await user.click(within(balloon).getByRole('button', { name: 'What are the groups?' }));
    const guide = await screen.findByRole('dialog', { name: 'PR groups' });
    expect(within(guide).getAllByText('Approved').length).toBeGreaterThan(0);
    expect(within(guide).getByText("You approved another person's PR; you wait for its author to merge it.")).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'PR groups' })).toBeNull());
    expect(done).not.toHaveBeenCalled();
  });
  /** @req FR:reactor/board-page/settings.appearance */
  it('picks System, Light, or Dark in a segmented control, keeps the icon of the selected one, keeps it in the window storage, and tells the shell', async () => {
    const user = userEvent.setup();
    const setTheme = vi.fn();
    await show(rig(START, { setTheme }));
    const group = screen.getByRole('group', { name: 'Theme' });
    expect(within(group).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['System', 'Light', 'Dark']);
    const icons = () => within(group).getAllByRole('button').map((b) => b.querySelector('svg')?.parentElement?.getAttribute('data-icon'));
    expect(icons()).toEqual(['system', 'light', 'dark']);
    expect(within(group).getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(group).getByRole('button', { name: 'Dark' }));
    expect(icons()).toEqual(['system', 'light', 'dark']);
    expect(setTheme).toHaveBeenCalledWith('dark');
    expect(localStorage.getItem('reactor.theme')).toBe('dark');
    expect(within(group).getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('icon library', () => {
  const open = async (user: User, repo = 'acme/web') => { await user.click(within(rowOf(repo)).getByRole('button', { name: /^Icon for/ })); return screen.findByRole('dialog', { name: 'Choose an icon' }); };
  /**
   * @req FR:reactor/board-page/settings.repos.icon.set
   * @req FR:reactor/board-page/settings.repos.icon.emoji
   */
  it('offers Fluent icons first in categories, saves one as fluent:Name, and keeps emoji on a second tab', async () => {
    const user = userEvent.setup();
    const r = await show();
    const dlg = await open(user);
    expect([...dlg.querySelectorAll('[data-section]')].map((x) => x.getAttribute('data-section'))).toEqual(['Work', 'Code', 'Product', 'Cloud and security', 'Data and money', 'People', 'Devices and media', 'Places and things', 'Shapes']);
    expect(dlg.querySelector('[data-cell] svg')).not.toBeNull();
    await user.type(within(dlg).getByRole('searchbox', { name: 'Search icons' }), 'launch');
    await user.click(within(dlg).getByRole('button', { name: 'Rocket' }));
    expect(r.puts.at(-1)).toEqual({ 'queue.emoji': 'acme/app=🧊;acme/web=fluent:Rocket' });
    const again = await open(user);
    expect(within(again).getByRole('button', { name: 'Rocket' }).getAttribute('aria-pressed')).toBe('true');
  });
  it('opens an emoji saved before on the Emoji tab, and shows it as an emoji', async () => {
    const user = userEvent.setup();
    await show();
    expect(within(rowOf('acme/app')).getByRole('button', { name: /^Icon for/ })).toHaveTextContent('🧊');
    const dlg = await open(user, 'acme/app');
    expect(within(dlg).getByRole('tab', { name: 'Emoji' })).toHaveAttribute('aria-selected', 'true');
  });
  it('shows a default Fluent icon, not an emoji, for a repo with none saved', async () => {
    await show();
    const btn = within(rowOf('acme/web')).getByRole('button', { name: /^Icon for/ });
    expect(btn.querySelector('svg')).not.toBeNull();
  });
  /** @req FR:reactor/board-page/settings.repos.icon.keys */
  it('moves through the icon grid with the arrow keys and picks on Enter', async () => {
    const user = userEvent.setup();
    const r = await show();
    const dlg = await open(user);
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(dlg.querySelector('[data-cell]'));
    await user.keyboard('{ArrowRight}{Enter}');
    expect(r.puts.at(-1)!['queue.emoji']).toMatch(/acme\/web=fluent:\w+/);
  });
  /** @req FR:reactor/board-page/settings.repos.icon.set */
  it('draws every icon of the catalog', async () => {
    const { ICON_NAMES } = await import('../src/iconData');
    const { FLUENT_ICONS } = await import('../src/genesis-icons');
    expect(ICON_NAMES.filter((n) => !FLUENT_ICONS[n])).toEqual([]);
  });
});

describe('layout of the Settings rows', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/settings.css'), 'utf8') as string;
  /** @req FR:reactor/board-page/settings.structure.strip */
  it('right-aligns the repo icons of a collection on its name line, spaced by a token', async () => {
    await show();
    const strip = screen.getByRole('region', { name: 'acme' }).querySelector('.rx-ph .rx-strip')!;
    expect(strip.querySelectorAll('svg, span').length).toBeGreaterThan(1);
    expect(css).toMatch(/\.rx-strip \{[^}]*justify-content: flex-end/);
    expect(css).toMatch(/\.rx-sc1 \{[^}]*margin-inline-start: -4px/);
    expect(css.match(/\.rx-sc1 \{[^}]*\}/)![0]).not.toMatch(/background|box-shadow|border/);
  });
  /** @req FR:reactor/board-page/settings.align */
  it('gives the switch and the menu of collection rows and repo rows the same right-hand columns', () => {
    expect(css).toMatch(/\.rx-rr \{[^}]*40px 32px;/);
    expect(css).toMatch(/\.rx-mb\.fui-Button \{[^}]*width: 32px/);
    expect(css).toMatch(/\.rx-tri \{[^}]*width: 40px/);
  });
  /** @req FR:reactor/board-page/settings.appearance */
  it('fills the selected theme segment with a brand shade, on-brand text, and a brand outline', () => {
    expect(css).toMatch(/\.rx-segb\[aria-pressed=true\], \.rx-segb\[aria-selected=true\] \{[^}]*background: var\(--rx-seg-fill\)[^}]*color: var\(--gen-color-text-on-brand\)[^}]*box-shadow: inset 0 0 0 1px/);
  });
  /** @req FR:reactor/board-page/settings.appearance.contrast */
  it('gives the selected segment AA contrast with white text, in light and dark, from Genesis brand values', () => {
    const lum = (hex: string) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!; };
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
    const ramp = { 'brand-70': '#6f4bb2', 'brand-110': '#5c32a6' };
    expect(css).toMatch(/--rx-seg-fill: var\(--gen-color-brand-70\)/);
    expect(css).toMatch(/\[data-gen-mode=dark\][^{]*\{[^}]*--rx-seg-fill: var\(--gen-color-brand-110\)/);
    for (const c of Object.values(ramp)) expect(ratio(c, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    // Genesis resolves brand-110 to the darker shade in dark mode, and brand-70 to the same shade in light.
    expect(lum(ramp['brand-110'])).toBeLessThan(lum('#9a81ca'));
  });
});

describe('section headings', () => {
  /** @req FR:reactor/board-page/settings.structure */
  it('draws Collections and Appearance with the one heading style', async () => {
    await show();
    const heads = ['Collections', 'Appearance'].map((n) => screen.getByRole('heading', { level: 3, name: n }));
    for (const h of heads) expect(h.parentElement).toHaveClass('rx-lab');
    expect(heads[0]!.tagName).toBe(heads[1]!.tagName);
    expect(heads[0]!.className).toBe(heads[1]!.className);
  });
  /** @req FR:reactor/board-page/settings.about */
  it('sets the About well apart from Appearance, by a Genesis token', () => {
    const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/about.css'), 'utf8') as string;
    expect(css).toMatch(/\.rx-about \{[^}]*margin: *calc\(var\(--gen-space-xxxl\) \* 2\) auto/);
  });
});

describe('about', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/about.css'), 'utf8') as string;
  const rules = (sel: string) => css.split('}').filter((b) => b.replace(/\/\*[^]*?\*\//g, '').trim().startsWith(sel + ' {')).map((b) => b.slice(b.indexOf('{') + 1)).join(' ');
  const card = () => screen.getByRole('region', { name: 'About Reactor' });
  /**
   * @req FR:reactor/board-page/settings.about
   * @req FR:reactor/board-page/settings.about.logo
   * @req FR:reactor/board-page/settings.about.ribbons
   */
  it('has no section label, and shows the SVG logo, with no orbit ring, beside CATALYST over Reactor, with the ribbon canvas', async () => {
    await show(rig(START, { version: '1.4.0' }));
    expect(screen.queryByRole('heading', { name: 'About' })).toBeNull();
    const lockup = card().querySelector('.rx-lockup')!;
    expect(lockup.firstElementChild!.tagName.toLowerCase()).toBe('svg');
    expect(lockup.querySelectorAll('svg ellipse')).toHaveLength(3);
    expect(lockup.querySelector('svg linearGradient')).not.toBeNull();
    // One left-to-right ramp over the whole mark: Genesis accent (cyan) to Genesis brand (violet). @req FR:reactor/board-page/settings.about.logo
    const grad = lockup.querySelector('svg linearGradient')!;
    expect([grad.getAttribute('x1'), grad.getAttribute('y1'), grad.getAttribute('x2'), grad.getAttribute('y2'), grad.getAttribute('gradientUnits')]).toEqual(['5.5', '0', '114.5', '0', 'userSpaceOnUse']);
    expect([...grad.querySelectorAll('stop')].map((x) => x.getAttribute('style'))).toEqual(['stop-color: var(--gen-color-accent-80);', 'stop-color: var(--gen-color-brand-80);']);
    expect(lockup.querySelector('svg')!.outerHTML).not.toMatch(/#[0-9a-fA-F]{6}/);
    expect(lockup.querySelector('svg')).toHaveAttribute('data-gen-mode', 'light');
    expect([...lockup.querySelectorAll('.rx-asuite, .rx-aname')].map((e) => e.textContent)).toEqual(['Catalyst', 'Reactor']);
    expect(card().querySelectorAll('.rx-acard > canvas[data-ribbons]')).toHaveLength(1);
    expect(card().querySelector('img')).toBeNull();
    expect(lockup.querySelector('svg')!.outerHTML).not.toMatch(/currentColor/);
    expect(card()).not.toHaveTextContent('⚛');
  });
  /**
   * @req FR:reactor/board-page/settings.about
   * @req FR:reactor/board-page/settings.about.version
   */
  it('shows the headline, the line, the year and owner, and the version in monospace beside Reactor, and no links or file in the card', async () => {
    await show(rig(START, { version: '1.2.3' }));
    const c = card();
    expect(within(c).getByText('Development in perpetual motion.')).toBeInTheDocument();
    expect(within(c).getByText('Autonomous engineering across all your repositories.')).toBeInTheDocument();
    expect(within(c).getByText(`© ${new Date().getFullYear()} Xerilium LLC`)).toBeInTheDocument();
    const ver = within(c).getByText('v1.2.3');
    expect(ver.previousElementSibling).toHaveTextContent('Reactor');
    expect(rules('.rx-aver')).toMatch(/--gen-type-code-family/);
    expect(rules('.rx-arow')).toMatch(/align-items: *baseline/);
    expect(c.querySelector('.rx-acard')).not.toHaveTextContent(/json|policy/i);
      });
  /** @req FR:reactor/board-page/settings.about.tone */
  it('shows the headline, the line, and the copyright semi-transparent, the name at full strength, with small gaps', () => {
    for (const c of ['.rx-ahead', '.rx-atag', '.rx-acopy']) expect(rules(c), c).toMatch(/opacity: *\.\d+/);
    for (const c of ['.rx-aname', '.rx-asuite']) expect(rules(c), c).not.toMatch(/opacity/);
    expect(rules('.rx-ahead')).toMatch(/margin: *[1-2](\.\d+)?cqw 0 0 var\(--rx-tx\)/);
    expect(rules('.rx-acopy')).toMatch(/margin: *[1-2](\.\d+)?cqw 0 0 var\(--rx-tx\)/);
    expect(rules('.rx-acopy')).not.toMatch(/margin: *auto/);
  });
  /** @req FR:reactor/board-page/settings.about.align */
  it('trims the lockup text to the CATALYST cap line and the Reactor baseline, and stretches the logo between them', () => {
    expect(rules('.rx-asuite')).toMatch(/text-box: *trim-both cap alphabetic|text-box-trim: *trim-start/);
    expect(rules('.rx-aname')).toMatch(/text-box: *trim-both cap alphabetic|text-box-trim: *trim-end/);
    expect(rules('.rx-lockup')).toMatch(/align-items: *stretch/);
    expect(rules('.rx-mark')).toMatch(/height: *100%/);
  });
  it('shows no version when the shell has none', async () => {
    await show();
    expect(screen.queryByText(/^v\d/)).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.about */
  it('holds no links, which live in the Help menu', async () => {
    await show();
    expect(within(card()).queryByRole('button')).toBeNull();
    expect(within(card()).queryByRole('link')).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.about.scale */
  it('fills the width at the mockup aspect and sizes everything in container units', () => {
    expect(rules('.rx-about')).toMatch(/container-type: *inline-size/);
    expect(rules('.rx-acard')).not.toMatch(/aspect-ratio/);
    for (const c of ['.rx-aname', '.rx-ahead', '.rx-atag', '.rx-acopy', '.rx-asuite', '.rx-aver', '.rx-mark']) expect(rules(c), c).toMatch(/\dcqw/);
    expect(rules('.rx-aname')).not.toMatch(/\dpx/);
  });
  /**
   * @req FR:reactor/board-page/settings.about.align
   * @req FR:reactor/board-page/settings.about.themed
   */
  it('left-aligns every About text on one edge and follows the theme with a dark and a light surface', async () => {
    await show(rig(START, { version: '1.4.0' }));
    expect(rules('.rx-acard')).toMatch(/align-items: *flex-start/);
    for (const c of ['.rx-ahead', '.rx-atag', '.rx-acopy']) expect(rules(c), c).toMatch(/margin:[^;]*var\(--rx-tx\)/);
    expect(rules('.rx-acard')).toMatch(/--rx-tx: *calc\(var\(--rx-lw\) \+ var\(--rx-gap\)\)/);
    expect(rules('.rx-lockup')).toMatch(/grid-template-columns: *var\(--rx-lw\) auto; *column-gap: *var\(--rx-gap\)/);
    expect(card().querySelector('.rx-abar')).toBeNull();
    expect(rules('.rx-arow')).toMatch(/white-space: *nowrap/);
    expect(rules('.rx-about')).toMatch(/text-align: *start/);
    for (const c of ['.rx-about', '.rx-acard', '.rx-lt', '.rx-ahead', '.rx-atag', '.rx-acopy']) expect(rules(c), c).not.toMatch(/text-align: *(center|right|end)|justify-content: *(center|flex-end)|align-items: *(center|flex-end)|margin-inline: *auto/);
    for (const c of ['.rx-ahead', '.rx-atag', '.rx-acopy']) expect(card().querySelector(c)).not.toBeNull();
    expect(css).toMatch(/\[data-gen-mode=dark\]\) \.rx-about \{[^}]*color-scheme: *dark/);
    expect(rules('.rx-about')).toMatch(/--rx-surface: *linear-gradient\(135deg, *#fb/);
    expect(rules('.rx-acard')).toMatch(/background:/);
  });
});

describe('nested blocks', () => {
  /** @req FR:reactor/board-page/settings.nest */
  it('indent every nested block by one shared token, to the text after the parent chevron', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const css = readFileSync(join(__dirname, '..', 'src', 'settings.css'), 'utf8');
    // The chevron is 24px after the row padding, then one gap.
    expect(css).toContain('--rx-indent: calc(var(--gen-space-m) + 24px + var(--gen-space-s));');
    expect(css).not.toMatch(/--rx-kid\b/);
    const nested = css.split('\n').filter((l) => /^\.rx-kids|^\.rx-rules \{|^\.rx-catn/.test(l) && /padding(-inline-start)?:/.test(l));
    expect(nested.length).toBeGreaterThan(0);
    for (const l of nested) expect(l, l).toMatch(/var\(--rx-indent\)/);
    expect(css).toMatch(/\.rx-kids > \.rx-warn[^{]*\{[^}]*var\(--rx-indent\)/);
  });
});

describe('the repo count of a collection', () => {
  /** @req FR:reactor/board-page/settings.structure.count */
  it('says how many of its repos are on the board', async () => {
    await show(rig({ ...START, 'queue.exclude-repos': 'acme/web' }));
    const acme = screen.getByRole('region', { name: 'acme' });
    expect(acme.querySelector('.rx-ph')).toHaveTextContent('1 of 2 repos');
    expect(screen.getByRole('region', { name: 'beta' }).querySelector('.rx-ph')).toHaveTextContent('1 of 1 repo');
  });
});

describe('dialog buttons', () => {
  /** @req FR:reactor/board-page/settings.dialog.nowrap */
  it('never wrap a dialog button or a command', () => {
    const css = readFileSync(`${__dirname}/../src/settings.css`, 'utf8');
    expect(css).toMatch(/\.fui-DialogActions \{[^}]*flex-direction: row[^}]*flex-wrap: nowrap/);
    expect(css).toMatch(/\.fui-DialogActions \.fui-Button \{[^}]*white-space: nowrap/);
    expect(css).toMatch(/\.fui-DialogBody code[^{]*\{[^}]*white-space: nowrap/);
  });
});
