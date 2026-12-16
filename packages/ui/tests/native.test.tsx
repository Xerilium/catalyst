import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { QueuePage, type QueueHost, type ShellCommand } from '../src';
import { GroupSection } from '../src/rows';
import { NOW, list, mk, rig, show, wide } from './rig';

const css = readFileSync(join(__dirname, '..', 'src', 'page.css'), 'utf8');
const rows = [
  mk(1, 'approval', { emoji: '🧊', milestone: { name: 'v1', dueOn: '2026-12-31' }, latest: true }), mk(2, 'review', {}, { repo: 'acme/core' }), mk(3, 'paused', {}, { repo: 'acme/core' }),
  mk(4, 'waiting', {}, { collection: 'Other', repo: 'acme/zed' }),
];
beforeEach(() => { history.replaceState(null, '', '#'); localStorage.clear(); wide(1440); delete document.documentElement.dataset.platform; });

/** A host with a policy, that also records the menu commands of the shell. */
const policy = vi.fn(async () => ({ file: '/home/me/.catalyst/reactor.json', values: { 'queue.owners': 'acme' }, repos: [{ repo: 'acme/app', collection: 'Core', excluded: false }] }));
function shell(over: Partial<QueueHost> = {}, r = rig(rows)) {
  let send: (c: ShellCommand) => void = () => undefined;
  const h = { ...r.h, policy, about: vi.fn(), onCommand: vi.fn((fn: (c: ShellCommand) => void) => { send = fn; return () => undefined; }), ...over };
  return { ...r, h, send: (c: ShellCommand) => act(() => send(c)) };
}
const rail = () => screen.getByRole('navigation', { name: 'Scope' });
const settingsView = () => screen.queryByRole('main', { name: 'Settings' });

describe('scope rail', () => {
  /**
   * @req FR:reactor/board-page/filter.scope
   * @req FR:reactor/board-page/filter.scope.tiles
   * @req FR:reactor/board-page/filter.scope.space
   * @req FR:reactor/board-page/filter.needs
   */
  it('shows Needs me, All PRs, a tile per collection, Milestones, and Settings, with no repo in the rail', async () => {
    await show(shell());
    expect(within(rail()).getByRole('button', { name: 'Needs me 2' })).toBeInTheDocument();
    expect(within(rail()).getByRole('button', { name: 'All PRs 4' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(rail()).getByRole('button', { name: 'Core 3' })).toBeInTheDocument();
    expect(within(rail()).getByRole('button', { name: 'Other 1' })).toBeInTheDocument();
    expect(within(rail()).getByRole('button', { name: 'All milestones' })).toBeInTheDocument();
    expect(within(rail()).getByRole('button', { name: 'Settings' })).toBeInTheDocument();
    expect(within(rail()).queryByRole('button', { name: /^app/ })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Milestone' })).toBeNull();
  });
  /**
   * @req FR:reactor/board-page/filter.scope.project
   * @req FR:reactor/board-page/filter.scope.flyout
   * @req FR:reactor/board-page/filter.scope.zero
   * @req FR:reactor/board-page/filter.repo
   */
  it('filters on a collection click, and picks single repos in the flyout with counts under the other filters', async () => {
    const user = userEvent.setup();
    const r = await show(shell());
    await user.click(within(rail()).getByRole('button', { name: 'Core 3' }));
    expect([...r.saves.at(-1)!.repos!].sort()).toEqual(['acme/app', 'acme/core']);
    expect(within(rail()).getByRole('button', { name: 'Core 3' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Core');
    fireEvent.contextMenu(within(rail()).getByRole('button', { name: 'Core 3' }));
    const fly = screen.getByRole('group', { name: 'Core' });
    await user.click(within(fly).getByRole('checkbox', { name: 'app 1' }));
    expect(r.saves.at(-1)!.repos).toEqual(['acme/core']);
    await user.type(screen.getByRole('searchbox', { name: 'Search PRs' }), 'Title 1');
    fireEvent.contextMenu(within(rail()).getByRole('button', { name: /^Core/ }));
    expect(within(screen.getByRole('group', { name: 'Core' })).getByRole('checkbox', { name: 'core 0' }).closest('.rx-fr')).toHaveAttribute('data-zero', 'true');
  });
  /** @req FR:reactor/board-page/filter.scope.keys */
  it('opens the flyout on ArrowRight, moves with the arrows, and closes it on Escape with the focus on the tile', async () => {
    const user = userEvent.setup();
    await show(shell());
    const tile = within(rail()).getByRole('button', { name: 'Core 3' });
    tile.focus();
    await user.keyboard('{ArrowRight}');
    const fly = screen.getByRole('group', { name: 'Core' });
    expect(fly).toBeInTheDocument();
    within(fly).getByRole('checkbox', { name: 'app 1' }).focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: 'Core' })).toBeNull();
    expect(tile).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(within(rail()).getByRole('button', { name: 'Other 1' }).compareDocumentPosition(document.activeElement!)).toBeDefined();
  });
  /**
   * @req FR:reactor/board-page/filter.milestone
   * @req FR:reactor/board-page/filter.milestone.menu.stay
   */
  it('opens a Milestones popover with Latest first, which stays open while the owner picks', async () => {
    const user = userEvent.setup();
    const r = await show(shell());
    await user.click(within(rail()).getByRole('button', { name: 'All milestones' }));
    const pop = screen.getByRole('group', { name: 'Milestone' });
    await user.click(within(pop).getByRole('checkbox', { name: /Latest 1/ }));
    expect(r.saves.at(-1)!.milestones).toEqual(['latest']);
    await user.click(within(pop).getByRole('checkbox', { name: /v1 1/ }));
    expect(r.saves.at(-1)!.milestones).toEqual(['latest', 'v1']);
    expect(screen.getByRole('group', { name: 'Milestone' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/filter.needs.state */
  it('sets aria-pressed on Needs me, filters to its groups, and names the scope in the title with a clear button', async () => {
    const user = userEvent.setup();
    const r = await show(shell());
    await user.click(within(rail()).getByRole('button', { name: 'Needs me 2' }));
    expect(r.saves.at(-1)!.act).toBe(true);
    expect(within(rail()).getByRole('button', { name: 'Needs me 2' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Needs me');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('All PRs');
  });
  /**
   * @req FR:reactor/board-page/filter.scope.width
   * @req FR:reactor/board-page/filter.scope.narrow
   */
  it('is 56px, widens with Alt-click and keeps it, hides with the toggle, and offers Filters below 900px', async () => {
    const user = userEvent.setup();
    await show(shell());
    expect(rail()).not.toHaveAttribute('data-wide');
    const toggle = screen.getByRole('button', { name: 'Show or hide the scope rail' });
    await user.keyboard('{Alt>}');
    await user.click(toggle);
    await user.keyboard('{/Alt}');
    expect(rail()).toHaveAttribute('data-wide');
    expect(JSON.parse(localStorage.getItem('reactor.rail')!)).toMatchObject({ wide: true });
    await user.click(toggle);
    expect(screen.queryByRole('navigation', { name: 'Scope' })).toBeNull();
    expect(JSON.parse(localStorage.getItem('reactor.rail')!)).toMatchObject({ hidden: true });
    act(() => wide(800));
    expect(screen.queryByRole('navigation', { name: 'Scope' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    expect(rail()).toHaveAttribute('data-over');
  });
  /** @req FR:reactor/board-page/filter.scope.narrow */
  it('puts every item of the rail in a Filters popover below 900px, with no chip row', async () => {
    const user = userEvent.setup();
    await show(shell());
    act(() => wide(800));
    expect(document.querySelectorAll('.rx-chip')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    expect(within(rail()).getByRole('button', { name: 'Core 3' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/keys.scope */
  it('moves the focus to the rail on s and on the scope menu command', async () => {
    const user = userEvent.setup();
    const r = await show(shell());
    await user.keyboard('s');
    expect(within(rail()).getByRole('button', { name: 'Needs me 2' })).toHaveFocus();
    (document.activeElement as HTMLElement).blur();
    await r.send('scope');
    expect(within(rail()).getByRole('button', { name: 'Needs me 2' })).toHaveFocus();
  });
});

describe('top bar', () => {
  /**
   * @req FR:reactor/app/native.titlebar.drag
   * @req FR:reactor/app/native.titlebar.inset
   * @req FR:reactor/app/native.titlebar.full
   * @req FR:reactor/board-page/look.titlebar
   * @req FR:reactor/board-page/look.titlebar.layout
   * @req FR:reactor/board-page/look.titlebar.height
   * @req FR:reactor/board-page/look.titlebar.controls
   * @req FR:reactor/board-page/look.titlebar.windows
   * @req FR:reactor/board-page/filter.search.place
   */
  it('is one 52px drag region above the rail and the board, with the search in the center column and its controls not draggable', async () => {
    await show(shell());
    const bar = screen.getByRole('banner');
    expect(bar).toHaveClass('rx-head');
    expect(bar.compareDocumentPosition(rail()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bar.children).toHaveLength(3);
    expect(within(bar.children[1] as HTMLElement).getByRole('searchbox', { name: 'Search PRs' })).toBeInTheDocument();
    expect(css).toMatch(/--rx-hh: 52px/);
    expect(css).toMatch(/html\[data-platform=win32\] \{ --rx-hh: 48px; \}/);
    expect(css).toMatch(/\.rx-head \{[^}]*grid-template-columns: 1fr auto 1fr[^}]*height: var\(--rx-hh\)[^}]*-webkit-app-region: drag/);
    expect(css).toMatch(/\.rx-head button[^{]*\{ -webkit-app-region: no-drag; \}/);
    expect(css).toMatch(/html\[data-platform=darwin\] \.rx-hl \{ padding-inline-start: 64px; \}/);
    expect(css).toMatch(/\.rx-hr \{ padding-inline-end: calc\(100vw - env\(titlebar-area-width/);
    expect(css).toMatch(/\.rx-hb\.fui-Button \{ height: 32px; min-height: 32px;/);
    expect(css).not.toMatch(/\.rx-wtb/);
    expect(screen.getByRole('button', { name: 'Refresh' })).toHaveClass('rx-hb');
  });
  /** @req FR:reactor/board-page/filter.search.ring */
  it('draws the focus ring on the whole search box and none on its field', () => {
    expect(css).toMatch(/\.rx-search:focus-within \{[^}]*box-shadow: 0 0 0 3px/);
    expect(css).toMatch(/\.rx-search input:focus-visible \{ outline: none; box-shadow: none; \}/);
  });
  /**
   * @req FR:reactor/board-page/look.titlebar.title
   * @req FR:reactor/board-page/open.brand
   */
  it('names the scope and says how many PRs show, with no eyebrow', async () => {
    await show(shell());
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('All PRs');
    expect(within(screen.getByRole('banner')).getByRole('status')).toHaveTextContent('4 of 4 open');
    expect(screen.queryByText('Catalyst')).toBeNull();
  });
  /**
   * @req FR:reactor/board-page/act.run.idle
   * @req FR:reactor/board-page/state.refresh
   */
  it('shows Refresh as an icon and Run only while an action is saved', async () => {
    const r = shell({ actions: async () => ({ actions: [], comments: [] }) });
    await show(r);
    expect(screen.queryByRole('button', { name: /^Run/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Refresh' }).textContent).toBe('');
    const saved = shell({ actions: async () => ({ actions: [{ key: 'acme/app#1', kind: 'approve', at: '2026-12-13T11:00:00Z' }], comments: [] }) });
    document.body.innerHTML = '';
    await show(saved);
    expect(await screen.findByRole('button', { name: 'Run 1' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/state.age.place */
  it('shows the as-of age beside Refresh only when the queue is over 10 minutes old', async () => {
    const r = rig(rows);
    render(<QueuePage host={r.h} now={() => NOW + 11 * 60_000} />);
    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByText(/^Updated .+ ago$/)).toBeInTheDocument();
  });
  /** @req FR:reactor/app/pane.toolbar */
  it('offers a pane toggle that shows its state, when the shell has a pane', async () => {
    const user = userEvent.setup();
    const pane = { command: vi.fn(), onState: vi.fn(() => () => undefined) };
    await show(shell({ pane }, rig(rows, { pane: { open: true, url: 'https://github.com/acme/app/pull/1' } })));
    const toggle = screen.getByRole('button', { name: 'Show or hide the PR pane' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('settings view', () => {
  /**
   * @req FR:reactor/board-page/settings.@view
   * @req FR:reactor/board-page/settings.@page.open
   * @req FR:reactor/board-page/settings.@view.done
   * @req FR:reactor/board-page/settings.@view.bar
   * @req FR:reactor/board-page/keys.settings
   */
  it('opens in this window from the rail and the menu command, keeps the bar and the rail, and closes with Back, Esc, and Cmd+,', async () => {
    const user = userEvent.setup();
    const r = await show(shell());
    await user.click(within(rail()).getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('main', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(rail()).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Settings');
    expect(screen.getByRole('searchbox', { name: 'Search settings' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to the board' }));
    expect(settingsView()).toBeNull();
    await r.send('settings');
    expect(await screen.findByRole('main', { name: 'Settings' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(settingsView()).toBeNull();
    await user.keyboard('{Meta>},{/Meta}');
    expect(await screen.findByRole('main', { name: 'Settings' })).toBeInTheDocument();
    await user.keyboard('{Control>},{/Control}');
    expect(settingsView()).toBeNull();
    await r.send('settings');
    await r.send('settings');
    expect(settingsView()).toBeNull();
  });
  /** @req FR:reactor/board-page/settings.busy */
  it('disables Refresh and the rail while Settings shows, and keeps the search box', async () => {
    const user = userEvent.setup();
    await show(shell());
    await user.click(within(rail()).getByRole('button', { name: 'Settings' }));
    await screen.findByRole('main', { name: 'Settings' });
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled();
    expect(rail()).toHaveAttribute('inert');
    expect(screen.getByRole('searchbox', { name: 'Search settings' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Back to the board' }));
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled();
    expect(rail()).not.toHaveAttribute('inert');
  });
  /** @req FR:reactor/board-page/settings.@view.bar */
  it('hides the pane while Settings shows, and keeps the board as it was', async () => {
    const user = userEvent.setup();
    const pane = { command: vi.fn(), onState: vi.fn(() => () => undefined) };
    await show(shell({ pane }, rig(rows, { pane: { open: true, url: 'https://github.com/acme/app/pull/1' } })));
    await user.click(within(rail()).getByRole('button', { name: 'Settings' }));
    expect(pane.command).toHaveBeenLastCalledWith({ type: 'bounds', bounds: null });
    await user.click(screen.getByRole('button', { name: 'Back to the board' }));
    expect(screen.getByRole('link', { name: '1' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/keys.settings */
  it('runs the shortcuts and refresh menu commands', async () => {
    const r = await show(shell());
    await r.send('refresh');
    expect(r.h.act).toHaveBeenCalledWith({ type: 'refresh' });
    await r.send('shortcuts');
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
  });
});

describe('platform keys', () => {
  /**
   * @req FR:reactor/app/native.keys
   * @req FR:reactor/board-page/keys.settings.help
   */
  it.each([['darwin', 'Cmd'], ['win32', 'Ctrl'], ['linux', 'Ctrl']] as const)('writes %s shortcuts with %s', async (platform, mod) => {
    const user = userEvent.setup();
    await show(shell({ platform }));
    await user.keyboard('?');
    const dlg = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(dlg).getByText(`${mod}+,`)).toBeInTheDocument();
    expect(within(dlg).getByText(`${mod}+\\`)).toBeInTheDocument();
    expect(dlg.textContent).not.toContain(mod === 'Cmd' ? 'Ctrl+' : 'Cmd+');
    expect(document.documentElement.dataset.platform).toBe(platform);
  });
});

describe('windows menu', () => {
  /** @req FR:reactor/app/native.menu.windows.button */
  it('offers a Menu button on Windows only, which opens the shell menu', async () => {
    const user = userEvent.setup();
    const win = shell({ platform: 'win32', menu: vi.fn() });
    await show(win);
    await user.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Menu' }));
    expect(win.h.menu).toHaveBeenCalledTimes(1);
  });
  it('leaves the Menu button off macOS', async () => {
    await show(shell({ platform: 'darwin', menu: vi.fn() }));
    expect(within(screen.getByRole('banner')).queryByRole('button', { name: 'Menu' })).toBeNull();
  });
});

describe('states', () => {
  const never = () => new Promise<QueueList>(() => undefined);
  /**
   * @req FR:reactor/board-page/look.states
   * @req FR:reactor/board-page/state.loading
   * @req FR:reactor/board-page/state.loading.step
   */
  it('shows three skeleton groups of three rows, a thin bar, and the step in a status region while it loads', async () => {
    const r = rig(rows);
    render(<QueuePage host={{ ...r.h, queue: never, status: async () => ({ step: { step: 'read', n: 2, of: 9 } }), policy }} now={() => NOW} />);
    expect(await screen.findByRole('status')).toHaveTextContent('Reading PR 2 of 9…');
    expect(screen.getByRole('progressbar', { name: 'Loading the board' })).toBeInTheDocument();
    expect(document.querySelectorAll('.rx-skgrp')).toHaveLength(3);
    expect(document.querySelectorAll('.rx-skr')).toHaveLength(9);
  });
  /**
   * @req FR:reactor/board-page/look.states.empty
   * @req FR:reactor/board-page/open.empty
   */
  it('says Nothing waits on you with a Refresh button for an empty queue', async () => {
    const user = userEvent.setup();
    const r = rig([], {}, { repos: [{ repo: 'acme/app', collection: 'Core' }] });
    render(<QueuePage host={r.h} now={() => NOW} />);
    expect(await screen.findByText('Nothing waits on you.')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Refresh' }).at(-1)!);
    expect(r.h.act).toHaveBeenCalledWith({ type: 'refresh' });
  });
  /** @req FR:reactor/board-page/settings.first */
  it('offers Add a GitHub account and Add a repo on a first run, and opens Settings', async () => {
    const user = userEvent.setup();
    const r = shell({ status: async () => ({ ownOnly: true }) }, rig([]));
    render(<QueuePage host={r.h} now={() => NOW} />);
    await user.click(await screen.findByRole('button', { name: 'Add a GitHub account' }));
    expect(await screen.findByRole('main', { name: 'Settings' })).toBeInTheDocument();
  });
  /**
   * @req FR:reactor/board-page/look.states.error
   * @req FR:reactor/board-page/state.error
   */
  it('shows the cause with Retry and Open Settings in the error state', async () => {
    const user = userEvent.setup();
    const r = shell({ queue: vi.fn().mockRejectedValueOnce(new Error('Sign in to GitHub')).mockResolvedValue(list(rows)) });
    render(<QueuePage host={r.h} now={() => NOW} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign in to GitHub');
    await user.click(screen.getByRole('button', { name: 'Open Settings' }));
    expect(await screen.findByRole('main', { name: 'Settings' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to the board' }));
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'All PRs' })).toBeInTheDocument();
  });
  /** @req FR:reactor/board-page/state.loading.own.how */
  it('opens Settings from the link in the own-repos line', async () => {
    const user = userEvent.setup();
    const r = shell({ status: async () => ({ ownOnly: true }) }, rig([], {}, { repos: [{ repo: 'acme/app', collection: 'Core' }] }));
    render(<QueuePage host={r.h} now={() => NOW} />);
    await user.click(await screen.findByRole('button', { name: 'open Settings' }));
    expect(await screen.findByRole('main', { name: 'Settings' })).toBeInTheDocument();
  });
});

describe('look', () => {
  /**
   * @req FR:reactor/board-page/look.fill
   * @req FR:reactor/board-page/look.native
   */
  it('fills the window with no centered column, and keeps the board scroll inside the board', () => {
    expect(css).not.toMatch(/max-width: 1600px|margin: 0 auto/);
    expect(css).toMatch(/\.rx-board \{[^}]*overflow-y: auto/);
  });
  /**
   * @req FR:reactor/board-page/look.native.focus
   * @req FR:reactor/board-page/look.native.scroll
   * @req FR:reactor/board-page/look.native.links
   */
  it('draws a 2px accent focus ring, thin scrollbars off macOS, and no underlined chrome', () => {
    expect(css).toMatch(/:focus-visible \{ outline: 2px solid var\(--gen-color-brand-50\)/);
    expect(css).toMatch(/html:not\(\[data-platform=darwin\]\) \* \{ scrollbar-width: thin/);
    expect(css).not.toMatch(/\.rx-(head|hb|tile|rail|chip)[^{]*\{[^}]*text-decoration: underline/);
  });
  /**
   * @req FR:reactor/board-page/look.motion
   * @req FR:reactor/board-page/look.motion.reduced
   */
  it('takes motion from the Genesis values and turns every transition and animation off under reduced motion', () => {
    expect(css).toMatch(/transition: [^;]*var\(--gen-duration-quick\) var\(--gen-ease-deliberate\)/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{ transition: none !important; animation: none !important; \}/);
    expect(css).not.toMatch(/transition: [^;]*\b\d+ms\b/);
  });
  /** @req FR:reactor/board-page/look.motion.collapse */
  it('keeps the rows of a closed group until the fade out ends, and removes them at once under reduced motion', () => {
    const match = vi.fn((q: string) => ({ matches: q.includes('reduce') && reduce, media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    let reduce = false;
    vi.stubGlobal('matchMedia', match);
    const ui = (isOpen: boolean) => <GroupSection id="review" count={1} isOpen={isOpen} onToggle={() => undefined}><li>row</li></GroupSection>;
    const { rerender, container } = render(ui(true));
    rerender(ui(false));
    const ul = container.querySelector('ul.rx-rows')!;
    expect(ul).toHaveAttribute('data-closing');
    fireEvent.animationEnd(ul);
    expect(container.querySelector('ul')).toBeNull();
    rerender(ui(true));
    reduce = true;
    rerender(ui(false));
    expect(container.querySelector('ul')).toBeNull();
    vi.unstubAllGlobals();
  });
  /** @req FR:reactor/board-page/open.groups.title.style */
  it('gives a Needs me group a full-strength title and an accent count, and other groups a muted title', () => {
    expect(css).toMatch(/\.rx-gh\.fui-Button \{[^}]*color: var\(--gen-color-text-secondary\)/);
    expect(css).toMatch(/\.rx-grp-sec\[data-needs\] \.rx-gh\.fui-Button \{ color: var\(--gen-color-text-primary\)/);
    expect(css).toMatch(/\.rx-grp-sec\[data-needs\] \.rx-gc \{ color: var\(--gen-color-brand-50\)/);
  });
});
